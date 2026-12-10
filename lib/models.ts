import type { CatalogModel } from "@/lib/types";

const OSS_MARKERS = /\b(open[ -]?(?:source|weight|model)|llama|mistral|mixtral|qwen|deepseek|gemma|falcon|olmo|phi[- ]|command-r|nemotron|glm|kimi|hermes|yi[- ]|nous)\b/i;

type OpenRouterModel = {
  id?: string; name?: string; description?: string; context_length?: number;
  pricing?: { prompt?: string; completion?: string };
  architecture?: { output_modalities?: string[] };
};

export function normalizeModels(data: unknown): CatalogModel[] {
  const records = (data as { data?: OpenRouterModel[] })?.data ?? [];
  return records.flatMap((model) => {
    const id = model.id ?? "";
    const name = model.name ?? id;
    const description = model.description ?? "";
    const textCapable = !model.architecture?.output_modalities || model.architecture.output_modalities.includes("text");
    if (!id || !textCapable || !OSS_MARKERS.test(`${id} ${name} ${description}`)) return [];
    const [provider] = id.split("/");
    return [{
      id, name, provider: provider || "Unknown", description,
      contextLength: model.context_length ?? 0,
      promptPrice: Number(model.pricing?.prompt ?? 0) * 1_000_000,
      completionPrice: Number(model.pricing?.completion ?? 0) * 1_000_000,
    }];
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export function estimateCost(model: CatalogModel, promptTokens?: number, completionTokens?: number) {
  if (promptTokens === undefined || completionTokens === undefined) return undefined;
  return (promptTokens / 1_000_000) * model.promptPrice + (completionTokens / 1_000_000) * model.completionPrice;
}
