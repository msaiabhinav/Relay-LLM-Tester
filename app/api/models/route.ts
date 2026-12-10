import { normalizeModels } from "@/lib/models";

export const revalidate = 3600;

export async function GET() {
  try {
    const response = await fetch("https://openrouter.ai/api/v1/models?output_modalities=text", { next: { revalidate: 3600 } });
    if (!response.ok) throw new Error("OpenRouter catalog is unavailable.");
    return Response.json({ models: normalizeModels(await response.json()), heuristic: true });
  } catch (error) {
    return Response.json({ message: error instanceof Error ? error.message : "Could not load models." }, { status: 502 });
  }
}
