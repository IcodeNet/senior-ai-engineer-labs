import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { governanceFilter } from "./northbank.ts";
import { cosine, exhaustiveKnn, filteredKnn, vectorQuery, vectorSearchRequest, type StoredVector } from "./index.ts";

// Eight chunks on a plane. The four closest to the query are drafts; the approved ones are further away.
const DOCS: StoredVector[] = [
  { id: "d1", vector: [1, 0.05], approved: false },
  { id: "d2", vector: [1, 0.1], approved: false },
  { id: "d3", vector: [1, 0.15], approved: false },
  { id: "d4", vector: [1, 0.3], approved: true },
  { id: "d5", vector: [1, 0.5], approved: true },
  { id: "d6", vector: [0.5, 1], approved: true },
  { id: "d7", vector: [0, 1], approved: true },
  { id: "d8", vector: [1, 0.2], approved: false },
];
const QUERY = [1, 0];
const approved = (d: StoredVector) => d.approved;
const ids = (hits: { id: string }[]) => hits.map((h) => h.id);

describe("vector query parameters", () => {
  test("k, fields, exhaustive and weight have safe defaults", () => {
    assert.deepEqual(vectorQuery([0.1, 0.2], { k: 5 }), { kind: "vector", vector: [0.1, 0.2], fields: "contentVector", k: 5, exhaustive: false, weight: 1 });
    assert.deepEqual(vectorQuery([1], { k: 50, exhaustive: true, weight: 2, fields: "titleVector" }), { kind: "vector", vector: [1], fields: "titleVector", k: 50, exhaustive: true, weight: 2 });
  });

  test("k must be a positive integer and weight a positive number", () => {
    assert.throws(() => vectorQuery([1], { k: 0 }), /k must be a positive integer, got 0/);
    assert.throws(() => vectorQuery([1], { k: 2.5 }), RangeError);
    assert.throws(() => vectorQuery([1], { k: 3, weight: 0 }), /weight must be a positive number, got 0/);
    assert.throws(() => vectorQuery([1], { k: 3, weight: -1 }), RangeError);
    assert.throws(() => vectorQuery([], { k: 3 }), /non-empty/);
    assert.throws(() => vectorQuery([1, Number.NaN], { k: 3 }), /finite/);
  });

  test("the request is always governed, and a caller filter can only narrow it", () => {
    const request = vectorSearchRequest([vectorQuery([1, 0], { k: 3 }), vectorQuery([0, 1], { k: 7 })], "2026-11-28", { filter: "title eq 'ISA allowance'" });
    assert.equal(request.filter, `(${governanceFilter("2026-11-28")}) and (title eq 'ISA allowance')`);
    assert.equal(request.vectorFilterMode, "preFilter");
    assert.equal(request.top, 7, "top defaults to the largest k");
    assert.equal(request.select, "id,title,chunk,sourceUri,status");
    assert.equal(vectorSearchRequest([vectorQuery([1], { k: 3 })], "2026-11-28").filter, governanceFilter("2026-11-28"));
  });

  test("only the stable filter modes are accepted", () => {
    const q = [vectorQuery([1], { k: 3 })];
    assert.equal(vectorSearchRequest(q, "2026-11-28", { filterMode: "postFilter" }).vectorFilterMode, "postFilter");
    assert.throws(() => vectorSearchRequest(q, "2026-11-28", { filterMode: "strictPostFilter" as never }), /unsupported vectorFilterMode strictPostFilter/);
    assert.throws(() => vectorSearchRequest([], "2026-11-28"), RangeError);
  });
});

describe("pre-filtering and post-filtering", () => {
  test("cosine compares direction", () => {
    assert.equal(cosine([1, 0], [2, 0]), 1);
    assert.ok(Math.abs(cosine([1, 0], [0, 1])) < 1e-12);
    assert.throws(() => cosine([1], [1, 2]), /dimensions differ/);
  });

  test("exhaustive KNN over the filtered set is the ground truth", () => {
    assert.deepEqual(ids(exhaustiveKnn(DOCS, QUERY, 3, approved)), ["d4", "d5", "d6"]);
    assert.deepEqual(ids(exhaustiveKnn(DOCS, QUERY, 3)), ["d1", "d2", "d3"]);
  });

  test("preFilter returns k approved results whenever k exist, on one shard or many", () => {
    assert.deepEqual(ids(filteredKnn(DOCS, QUERY, 3, approved, "preFilter")), ["d4", "d5", "d6"]);
    assert.deepEqual(ids(filteredKnn(DOCS, QUERY, 3, approved, "preFilter", 2)), ["d4", "d5", "d6"]);
  });

  test("postFilter can return fewer than k, even nothing, when the nearest neighbours fail the filter", () => {
    assert.deepEqual(ids(filteredKnn(DOCS, QUERY, 3, approved, "postFilter")), []);
    assert.deepEqual(ids(filteredKnn(DOCS, QUERY, 5, approved, "postFilter")), ["d4"], "a larger k reduces the false negatives");
    assert.deepEqual(ids(filteredKnn(DOCS, QUERY, 3, approved, "postFilter", 2)), ["d4", "d5"], "each shard filters its own top k");
  });

  test("whatever the mode, a draft never comes back", () => {
    for (const mode of ["preFilter", "postFilter"] as const)
      for (const k of [1, 3, 8]) for (const h of filteredKnn(DOCS, QUERY, k, approved, mode, 2)) assert.ok(DOCS.find((d) => d.id === h.id)!.approved);
  });

  test("bad arguments are rejected", () => {
    assert.throws(() => filteredKnn(DOCS, QUERY, 0, approved, "preFilter"), RangeError);
    assert.throws(() => filteredKnn(DOCS, QUERY, 3, approved, "preFilter", 0), RangeError);
  });
});
