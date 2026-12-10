import type { ChatMessage, StreamEvent } from "@/lib/types";

type Usage = { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };

const encoder = new TextEncoder();
const RETRY_DELAY_MS = 10_000;
export const MAX_KEY_SLOT = 4;

function event(payload: StreamEvent) {
  return encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
}

function retryableStatus(status: number) {
  return status === 408 || status === 429 || status >= 500;
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

export function apiKeyForSlot(slot: number) {
  const numberedKey = process.env[`OPENROUTER_API_KEY-${slot}`]?.trim();
  if (numberedKey) return numberedKey;
  return slot === 1 ? process.env.OPENROUTER_API_KEY?.trim() : undefined;
}

function sanitizeUpstreamBody(body: string) {
  return body
    .replace(/Bearer\s+[^\s"']+/gi, "Bearer [redacted]")
    .replace(/sk-or-v1-[A-Za-z0-9_-]+/g, "[redacted]")
    .slice(0, 20_000);
}

function friendlyError(status: number | undefined, keySlot: number) {
  const key = `Key ${keySlot}`;
  if (status === 401 || status === 403) return `${key} · authentication failed`;
  if (status === 402) return `${key} · insufficient credits for this model's maximum output`;
  if (status === 404) return `${key} · model or endpoint unavailable`;
  if (status === 429) return `${key} · rate limited`;
  if (status && status >= 500) return `${key} · OpenRouter or provider error`;
  if (status) return `${key} · request rejected (HTTP ${status})`;
  return `${key} · network request failed`;
}

class UpstreamError extends Error {
  constructor(message: string, readonly status?: number, readonly upstreamBody?: string) {
    super(message);
  }
}

async function upstreamError(response: Response, keySlot: number) {
  const raw = sanitizeUpstreamBody(await response.text());
  return new UpstreamError(friendlyError(response.status, keySlot), response.status, raw);
}

async function hasLiveTextEndpoint(modelId: string, apiKey: string, keySlot: number, signal: AbortSignal) {
  const encodedModel = modelId.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(`https://openrouter.ai/api/v1/models/${encodedModel}/endpoints`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal,
  });
  if (!response.ok) throw await upstreamError(response, keySlot);
  const body = await response.json() as { data?: { endpoints?: unknown[] } };
  return (body.data?.endpoints?.length ?? 0) > 0;
}

export async function relayModel(
  modelId: string,
  messages: ChatMessage[],
  keySlot: number,
  apiKey: string,
  controller: ReadableStreamDefaultController<Uint8Array>,
  signal: AbortSignal,
  preflightAttempt = 0,
) {
  const startedAt = Date.now();
  const diagnostic = (
    stage: Extract<StreamEvent, { type: "diagnostic" }>["stage"],
    message: string,
    detail?: Record<string, unknown>,
    httpStatus?: number,
  ) => controller.enqueue(event({
    type: "diagnostic",
    modelId,
    stage,
    message,
    detail: { keySlot, ...detail },
    httpStatus,
    at: Date.now() - startedAt,
  }));

  try {
    diagnostic("preflight", `Checking live text-chat endpoint with Key ${keySlot}`);
    if (!await hasLiveTextEndpoint(modelId, apiKey, keySlot, signal)) {
      diagnostic("unavailable", "No live OpenRouter endpoint is available", { errorStage: "unavailable" });
      controller.enqueue(event({ type: "error", modelId, message: `Key ${keySlot} · no live text-chat endpoint` }));
      return;
    }
    diagnostic("preflight", `Live endpoint confirmed for Key ${keySlot}`);
  } catch (error) {
    const status = error instanceof UpstreamError ? error.status : undefined;
    const detail = error instanceof UpstreamError && error.upstreamBody ? { upstreamBody: error.upstreamBody } : undefined;
    if (signal.aborted) {
      controller.enqueue(event({ type: "error", modelId, message: "Request cancelled." }));
      return;
    }
    const nextAttempt = preflightAttempt + 1;
    if (!status || retryableStatus(status)) {
      diagnostic("retry", `Endpoint check with Key ${keySlot} failed; retrying in 10 seconds`, { errorStage: "preflight", attempt: nextAttempt, ...detail }, status);
      controller.enqueue(event({ type: "retry", modelId, attempt: nextAttempt, retryAfterMs: RETRY_DELAY_MS, message: friendlyError(status, keySlot), httpStatus: status }));
      await sleep(RETRY_DELAY_MS, signal);
      if (!signal.aborted) return relayModel(modelId, messages, keySlot, apiKey, controller, signal, nextAttempt);
      return;
    }
    diagnostic("unavailable", friendlyError(status, keySlot), { errorStage: "preflight", ...detail }, status);
    controller.enqueue(event({ type: "error", modelId, message: friendlyError(status, keySlot) }));
    return;
  }

  let attempt = 0;
  while (!signal.aborted) {
    attempt += 1;
    let sawOutput = false;
    try {
      const safeRequest = { model: modelId, messages, stream: true, stream_options: { include_usage: true } };
      diagnostic("queued", `Request attempt ${attempt} queued on Key ${keySlot}`, { request: safeRequest, attempt });
      diagnostic("request", "Connecting to OpenRouter", { headers: { "Content-Type": "application/json", "X-OpenRouter-Metadata": "enabled", Authorization: "Bearer [redacted]" }, attempt });
      const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "X-OpenRouter-Metadata": "enabled" },
        body: JSON.stringify(safeRequest),
        signal,
      });
      diagnostic("response", response.ok ? "OpenRouter accepted request" : "OpenRouter rejected request", {
        requestId: response.headers.get("x-request-id") ?? response.headers.get("x-openrouter-request-id") ?? undefined,
        contentType: response.headers.get("content-type") ?? undefined,
        attempt,
      }, response.status);
      if (!response.ok || !response.body) throw await upstreamError(response, keySlot);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let sawFirstToken = false;
      let usage: Usage | undefined;
      let resolvedModel: string | undefined;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const raw = line.slice(6).trim();
          if (raw === "[DONE]") continue;
          let chunk: { choices?: Array<{ delta?: { content?: string } }>; model?: string; usage?: Usage; error?: { code?: number; message?: string } };
          try {
            chunk = JSON.parse(raw);
          } catch {
            diagnostic("error", "Ignored malformed upstream stream chunk", { errorStage: "stream-parsing", attempt });
            continue;
          }
          if (chunk.error) {
            const status = typeof chunk.error.code === "number" ? chunk.error.code : undefined;
            throw new UpstreamError(friendlyError(status, keySlot), status, sanitizeUpstreamBody(raw));
          }
          resolvedModel = chunk.model ?? resolvedModel;
          usage = chunk.usage ?? usage;
          const content = chunk.choices?.[0]?.delta?.content;
          if (content) {
            sawOutput = true;
            if (!sawFirstToken) {
              sawFirstToken = true;
              diagnostic("first-token", "First output token received", { attempt });
            }
            controller.enqueue(event({ type: "delta", modelId, content }));
          }
        }
      }

      diagnostic("stream-complete", "Upstream stream closed", { attempt });
      controller.enqueue(event({
        type: "complete",
        modelId,
        resolvedModel,
        promptTokens: usage?.prompt_tokens,
        completionTokens: usage?.completion_tokens,
        totalTokens: usage?.total_tokens,
      }));
      return;
    } catch (error) {
      const status = error instanceof UpstreamError ? error.status : undefined;
      const message = signal.aborted ? "Request cancelled." : error instanceof Error ? error.message : friendlyError(status, keySlot);
      const upstreamBody = error instanceof UpstreamError ? error.upstreamBody : undefined;
      if (!signal.aborted && !sawOutput && (!status || retryableStatus(status))) {
        diagnostic("retry", `${message}. Retrying in 10 seconds.`, { errorStage: "transient", attempt, upstreamBody }, status);
        controller.enqueue(event({ type: "retry", modelId, attempt, retryAfterMs: RETRY_DELAY_MS, message, httpStatus: status }));
        await sleep(RETRY_DELAY_MS, signal);
        continue;
      }
      diagnostic("error", message, { errorStage: signal.aborted ? "cancelled" : sawOutput ? "stream-interrupted-after-output" : "final", attempt, upstreamBody }, status);
      controller.enqueue(event({ type: "error", modelId, message: sawOutput ? `${message} · partial output retained` : message }));
      return;
    }
  }
}

