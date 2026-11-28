import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { governanceFilter } from "./northbank.ts";
import { RRF_K, hybridRequest, maxRrfScore, reciprocalRank, rrf } from "./index.ts";

const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} is not ${expected}`);
const order = (fused: { id: string }[]) => fused.map((f) => f.id);

describe("reciprocal rank", () => {
  test("is weight / (k + rank), with Azure's documented constant k = 60 and ranks from 1", () => {
    assert.equal(RRF_K, 60);
    close(reciprocalRank(1), 1 / 61);
    close(reciprocalRank(10), 1 / 70);
    close(reciprocalRank(1, 60, 2), 2 / 61);
    assert.throws(() => reciprocalRank(0), /rank must be a positive integer/);
    assert.throws(() => reciprocalRank(1, 0), /k must be a positive number/);
    assert.throws(() => reciprocalRank(1, 60, 0), /weight must be a positive number/);
  });

  test("a small k makes the top positions count for much more", () => {
    assert.ok(reciprocalRank(1, 1) / reciprocalRank(2, 1) > 1.4);
    assert.ok(reciprocalRank(1, 60) / reciprocalRank(2, 60) < 1.02);
  });
});

describe("Reciprocal Rank Fusion", () => {
  const text = { ids: ["isa", "mortgage", "disputes", "overdraft"] };
  const vector = { ids: ["overdraft", "mortgage", "card"] };

  test("sums the reciprocal ranks of every list a document appears in, and records its ranks", () => {
    const fused = rrf([text, vector]);
    assert.deepEqual(order(fused), ["mortgage", "overdraft", "isa", "card", "disputes"]);
    close(fused[0].score, 2 / 62);
    assert.deepEqual(fused[0].ranks, [2, 2]);
    assert.deepEqual(fused.find((f) => f.id === "card")!.ranks, [null, 3]);
  });

  test("agreement wins: second in both lists outranks first in one list and fourth in the other", () => {
    const [first] = rrf([text, vector]);
    assert.equal(first.id, "mortgage");
    assert.ok(2 / 62 > 1 / 61 + 1 / 64);
  });

  test("only ranks matter, never the raw BM25 or cosine scores, so the scales need no normalising", () => {
    // The lists carry ids only. Whatever scores produced them, the fused result is the same.
    assert.deepEqual(order(rrf([{ ids: ["a", "b"] }, { ids: ["b", "a"] }])), ["a", "b"]);
  });

  test("equal scores are ordered deterministically", () => {
    const fused = rrf([{ ids: ["b", "a"] }, { ids: ["a", "b"] }]);
    close(fused[0].score, fused[1].score);
    assert.deepEqual(order(fused), ["a", "b"]);
  });

  test("a weight scales one list's contributions, as Azure's vector weighting does", () => {
    const lists = [{ ids: ["a", "b"] }, { ids: ["b", "a"], weight: 2 }];
    assert.deepEqual(order(rrf(lists)), ["b", "a"]);
    close(rrf(lists)[0].score, 1 / 62 + 2 / 61);
    assert.deepEqual(order(rrf([{ ids: ["a", "b"] }, { ids: ["b", "a"], weight: 0.5 }])), ["a", "b"]);
  });

  test("a repeated id counts once per list, at its first position", () => {
    const [only] = rrf([{ ids: ["a", "a", "b"] }]);
    close(only.score, 1 / 61);
    close(rrf([{ ids: ["a", "a", "b"] }])[1].score, 1 / 62);
  });

  test("top cuts the fused list, and bad input is rejected", () => {
    assert.deepEqual(order(rrf([text, vector], { top: 2 })), ["mortgage", "overdraft"]);
    assert.throws(() => rrf([]), RangeError);
    assert.throws(() => rrf([text], { top: 0 }), RangeError);
    assert.throws(() => rrf([{ ids: ["a"], weight: -1 }]), /weight must be a positive number/);
  });
});

describe("hybrid scores in Azure AI Search", () => {
  test("the maximum fused score is about 1/k per list, so 0.03 is a strong hybrid match", () => {
    close(maxRrfScore([1, 1]), 2 / 61);
    assert.ok(maxRrfScore([1, 1]) > 0.03 && maxRrfScore([1, 1]) < 0.033);
    assert.ok(maxRrfScore([1, 1, 1]) > maxRrfScore([1, 1]), "fusing three queries allows higher scores than fusing two");
  });

  test("the hybrid request sends text and vector together, governed, with the weight on the vector query", () => {
    const request = hybridRequest("overdraft fee", [0.1, 0.2], "2026-11-28", { weight: 1.5, k: 30, top: 5 });
    assert.deepEqual(request, {
      search: "overdraft fee",
      searchFields: "title,chunk",
      vectorQueries: [{ kind: "vector", vector: [0.1, 0.2], fields: "contentVector", k: 30, weight: 1.5 }],
      filter: governanceFilter("2026-11-28"),
      vectorFilterMode: "preFilter",
      select: "id,title,chunk,sourceUri,status",
      top: 5,
    });
    assert.equal(hybridRequest("isa", [1], "2026-11-28").vectorQueries[0].k, 50);
    assert.equal(hybridRequest("isa", [1], "2026-11-28", { filter: "title eq 'x'" }).filter, `(${governanceFilter("2026-11-28")}) and (title eq 'x')`);
  });

  test("a hybrid query needs real text and a vector", () => {
    assert.throws(() => hybridRequest("  ", [1], "2026-11-28"), /real search text/);
    assert.throws(() => hybridRequest("*", [1], "2026-11-28"), /real search text/);
    assert.throws(() => hybridRequest("isa", [], "2026-11-28"), /query vector/);
    assert.throws(() => hybridRequest("isa", [1], "2026-11-28", { weight: 0 }), RangeError);
  });
});
