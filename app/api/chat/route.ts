import type { ChatMessage } from "@/lib/types";
import { apiKeyForSlot, MAX_KEY_SLOT, relayModel } from "@/lib/server/openrouter";

export const runtime = "nodejs";

type RequestBody = { messages?: ChatMessage[]; models?: string[]; keySlot?: number };

export async function POST(request: Request) {
  let body: RequestBody;
  try {
    body = await request.json();
  } catch {
    return Response.json({ message: "Invalid JSON." }, { status: 400 });
  }

  const models = [...new Set(body.models ?? [])];
  const messages = body.messages ?? [];
  const keySlot = body.keySlot ?? 1;
  if (models.length < 1 || models.length > 10) return Response.json({ message: "Select between 1 and 10 models." }, { status: 400 });
  if (!messages.length || messages.some((item) => !item.content?.trim() || !["user", "assistant"].includes(item.role))) return Response.json({ message: "A visible conversation is required." }, { status: 400 });
  if (!Number.isInteger(keySlot) || keySlot < 1 || keySlot > MAX_KEY_SLOT) return Response.json({ message: "Choose a key slot from 1 to 4." }, { status: 400 });

  const apiKey = apiKeyForSlot(keySlot);
  if (!apiKey) return Response.json({ message: `Key ${keySlot} is not configured on the server.` }, { status: 500 });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      await Promise.all(models.map((modelId) => relayModel(modelId, messages, keySlot, apiKey, controller, request.signal)));
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" } });
}
