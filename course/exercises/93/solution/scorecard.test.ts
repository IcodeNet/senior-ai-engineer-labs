import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { NORTHBANK_THRESHOLDS, NORTHBANK_VECTOR_FIELD, embeddingFit, northbankScorecard, thresholdFailures, type Candidate } from "./index.ts";

// Synthetic measurements for the Northbank flow; values are illustrative, not benchmarks or prices.
const candidates: Candidate[] = [
  { name: "gpt-5-mini", model: "gpt-5-mini", kind: "chat", role: "answer", quality: 0.91, p95Ms: 3200, costPer1k: 120 },
  { name: "gpt-5-nano", model: "gpt-5-nano", kind: "small", role: "answer", quality: 0.78, p95Ms: 1500, costPer1k: 30 },
  { name: "gpt-5-mini (rewrite)", model: "gpt-5-mini", kind: "chat", role: "rewrite", quality: 0.95, p95Ms: 1400, costPer1k: 15 },
  { name: "gpt-5-nano (rewrite)", model: "gpt-5-nano", kind: "small", role: "rewrite", quality: 0.93, p95Ms: 600, costPer1k: 4 },
  { name: "text-embedding-3-small", model: "text-embedding-3-small", kind: "embedding", role: "embed", quality: 0.82, p95Ms: 120, costPer1k: 0.3, dimensions: 1536 },
  { name: "text-embedding-3-large", model: "text-embedding-3-large", kind: "embedding", role: "embed", quality: 0.86, p95Ms: 160, costPer1k: 1.9, dimensions: 3072 },
  { name: "text-embedding-3-large@1536", model: "text-embedding-3-large", kind: "embedding", role: "embed", quality: 0.85, p95Ms: 150, costPer1k: 1.9, dimensions: 1536 },
];
const byName = (name: string) => candidates.find((c) => c.name === name)!;

describe("thresholds: quality, latency and cost", () => {
  test("a candidate below the quality bar is rejected, however cheap and fast", () => {
    assert.deepEqual(thresholdFailures(byName("gpt-5-nano"), NORTHBANK_THRESHOLDS.answer, NORTHBANK_VECTOR_FIELD), ["quality 0.78 is below 0.85"]);
  });

  test("a candidate over the latency or cost bar is rejected, and every miss is reported", () => {
    assert.deepEqual(thresholdFailures(byName("gpt-5-mini (rewrite)"), NORTHBANK_THRESHOLDS.rewrite, NORTHBANK_VECTOR_FIELD), ["P95 1400 ms is above 800 ms"]);
    const slowAndDear = { ...byName("gpt-5-mini"), quality: 0.8, p95Ms: 5000, costPer1k: 250 };
    assert.equal(thresholdFailures(slowAndDear, NORTHBANK_THRESHOLDS.answer, NORTHBANK_VECTOR_FIELD).length, 3);
  });

  test("an embedding model cannot answer, and a chat model cannot embed", () => {
    assert.match(thresholdFailures({ ...byName("text-embedding-3-small"), role: "answer" }, NORTHBANK_THRESHOLDS.answer, NORTHBANK_VECTOR_FIELD).join(), /embedding model cannot fill the answer role/);
    assert.match(thresholdFailures({ ...byName("gpt-5-nano"), role: "embed" }, NORTHBANK_THRESHOLDS.embed, NORTHBANK_VECTOR_FIELD).join(), /small model cannot fill the embed role/);
  });
});

describe("the embedding dimension must match the index", () => {
  test("3,072 dimensions don't fit a 1,536-dimension vector field", () => {
    assert.deepEqual(embeddingFit(byName("text-embedding-3-large"), NORTHBANK_VECTOR_FIELD), { fits: false, reindex: false, reasons: ["dimensions 3072 do not match the index's vector field (1536)"] });
  });

  test("the same model at the same dimensions fits with no reindex", () => {
    assert.deepEqual(embeddingFit(byName("text-embedding-3-small"), NORTHBANK_VECTOR_FIELD), { fits: true, reindex: false, reasons: [] });
  });

  test("a different model at matching dimensions fits but needs a full re-embed and reindex", () => {
    assert.deepEqual(embeddingFit(byName("text-embedding-3-large@1536"), NORTHBANK_VECTOR_FIELD), { fits: true, reindex: true, reasons: [] });
    assert.deepEqual(embeddingFit({ ...byName("text-embedding-3-small"), dimensions: undefined }, NORTHBANK_VECTOR_FIELD).fits, false);
    assert.throws(() => embeddingFit(byName("gpt-5-mini"), NORTHBANK_VECTOR_FIELD), /not an embedding model/);
  });
});

describe("the Northbank scorecard", () => {
  test("chat model for answers, small model for rewrites, the index's own embedding model for vectors", () => {
    const card = northbankScorecard(candidates);
    assert.equal(card.answer.winner, "gpt-5-mini");
    assert.deepEqual(card.answer.rejected, [{ name: "gpt-5-nano", reasons: ["quality 0.78 is below 0.85"] }]);
    assert.equal(card.rewrite.winner, "gpt-5-nano (rewrite)");
    assert.equal(card.embed.winner, "text-embedding-3-small");
    assert.deepEqual(card.embed.rejected.map((r) => r.name), ["text-embedding-3-large"]);
    assert.deepEqual(card.embed.ranking.map((r) => r.name), ["text-embedding-3-small", "text-embedding-3-large@1536"]);
    assert.equal(card.embed.reindex, false);
  });

  test("choosing a different embedding model flags the reindex", () => {
    const card = northbankScorecard(candidates.filter((c) => c.name !== "text-embedding-3-small"));
    assert.equal(card.embed.winner, "text-embedding-3-large@1536");
    assert.equal(card.embed.reindex, true);
  });

  test("a role where every candidate fails has no winner, and duplicate names are rejected", () => {
    const strict = { ...NORTHBANK_THRESHOLDS, answer: { ...NORTHBANK_THRESHOLDS.answer, minQuality: 0.95 } };
    const card = northbankScorecard(candidates, NORTHBANK_VECTOR_FIELD, strict);
    assert.equal(card.answer.winner, null);
    assert.equal(card.answer.rejected.length, 2);
    assert.throws(() => northbankScorecard([...candidates, byName("gpt-5-mini")]), /duplicate candidate gpt-5-mini/);
  });
});
