import type { ChatMessage, StreamEvent } from "@/lib/types";

export type RunStatus = "idle" | "streaming" | "retrying" | "complete" | "unavailable" | "error";
export type Run = {
  text: string;
  status: RunStatus;
  keySlot: number;
  messages: ChatMessage[];
  attemptNumber: number;
  startedAt?: number;
  elapsed?: number;
  firstTokenMs?: number;
  retryAttempt?: number;
  retryAt?: number;
  error?: string;
  resolvedModel?: string;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
};
export type Diagnostic = Extract<StreamEvent, { type: "diagnostic" }>;
export type DiagnosticRecord = Diagnostic & { attemptNumber: number; keySlot: number };

export const EMPTY_RUN: Run = { text: "", status: "idle", keySlot: 1, messages: [], attemptNumber: 0 };
export const MAX_KEY_SLOT = 4;

export function memoryLabel(bytes: number) {
  return bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 ** 2).toFixed(2)} MB`;
}

export function outcomeFor(run: Run) {
  if (run.status === "streaming") return "Running";
  if (run.status === "retrying") return "Retrying";
  if (run.status === "unavailable") return "Unavailable";
  if (run.status === "error") return "Failed";
  if (run.status === "complete" && run.text.trim()) return "Succeeded";
  if (run.status === "complete") return "No output";
  return "Ready";
}

