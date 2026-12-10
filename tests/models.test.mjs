import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeModels, estimateCost } from "../lib/models.ts";

test("catalog retains text-capable open-weight candidates with normalized pricing", () => {
  const data = { data: [
    { id: "meta/llama", name: "Llama", context_length: 8192, pricing: { prompt: "0.000001", completion: "0.000002" } },
    { id: "vendor/closed", name: "Closed" },
    { id: "vendor/qwen-image", architecture: { output_modalities: ["image"] } },
  ] };
  const models = normalizeModels(data);
  assert.equal(models.length, 1);
  assert.equal(models[0].provider, "meta");
  assert.equal(models[0].contextLength, 8192);
  assert.equal(models[0].promptPrice, 1);
  assert.equal(models[0].completionPrice, 2);
  assert.equal(estimateCost(models[0], 1000, 500), 0.002);
  assert.equal(estimateCost(models[0], undefined, 500), undefined);
});

test("empty catalog returns an empty list", () => {
  assert.deepEqual(normalizeModels({}), []);
});
