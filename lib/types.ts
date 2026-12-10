export type CatalogModel = {
  id: string;
  name: string;
  provider: string;
  description: string;
  contextLength: number;
  promptPrice: number;
  completionPrice: number;
};

export type ChatMessage = { role: "user" | "assistant"; content: string };

export type StreamEvent =
  | { type: "delta"; modelId: string; content: string }
  | { type: "complete"; modelId: string; resolvedModel?: string; promptTokens?: number; completionTokens?: number; totalTokens?: number }
  | { type: "error"; modelId: string; message: string }
  | { type: "retry"; modelId: string; attempt: number; retryAfterMs: number; message: string; httpStatus?: number }
  | {
    type: "diagnostic";
    modelId: string;
    stage: "preflight" | "unavailable" | "queued" | "request" | "response" | "first-token" | "stream-complete" | "retry" | "error";
    at: number;
    message: string;
    httpStatus?: number;
    detail?: Record<string, unknown>;
  };
