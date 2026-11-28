import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { SEARCH_API, azureHttp, fakeHttp, live } from "./azure.ts";
import { INDEX_NAME, NORTHBANK_DOCUMENTS, governanceFilter, northbankIndex } from "./northbank.ts";
import {
  RERANK_WINDOW,
  SEMANTIC_CONFIG,
  northbankSemanticConfiguration,
  parseSemantic,
  rerank,
  semanticRequest,
  semanticSearch,
  validateSemantic,
  withSemantic,
  type SemanticIndex,
} from "./index.ts";

const messages = (index: SemanticIndex) => validateSemantic(index).map((p) => p.message);
const semanticIndex = () => withSemantic(northbankIndex(1536));

describe("the semantic configuration", () => {
  test("title is the title field and chunk the content field", () => {
    assert.deepEqual(northbankSemanticConfiguration(), {
      name: "northbank-semantic",
      prioritizedFields: { titleField: { fieldName: "title" }, prioritizedContentFields: [{ fieldName: "chunk" }], prioritizedKeywordsFields: [] },
    });
  });

  test("adding it keeps the rest of the index, so the update is in place", () => {
    const fromService = { ...northbankIndex(1536), "@odata.etag": '"0x1"', "@odata.context": "https://s/$metadata#indexes/$entity" };
    const updated = withSemantic(fromService);
    assert.equal("@odata.etag" in updated, false);
    assert.deepEqual(updated.fields, northbankIndex(1536).fields);
    assert.deepEqual(updated.vectorSearch, northbankIndex(1536).vectorSearch);
    assert.deepEqual(updated.semantic, { defaultConfiguration: SEMANTIC_CONFIG, configurations: [northbankSemanticConfiguration()] });
    assert.deepEqual(validateSemantic(updated), []);
  });

  test("other configurations survive and re-applying replaces rather than duplicates", () => {
    const other = { name: "titles-only", prioritizedFields: { titleField: { fieldName: "title" } } };
    const once = withSemantic({ ...northbankIndex(1536), semantic: { configurations: [other] } });
    const twice = withSemantic(once);
    assert.deepEqual(twice.semantic.configurations.map((c) => c.name), ["titles-only", SEMANTIC_CONFIG]);
  });

  test("semantic fields must exist, be text, and be searchable and retrievable", () => {
    const edit = (fields: { titleField?: { fieldName: string }; prioritizedContentFields?: { fieldName: string }[] }) => {
      const index = semanticIndex();
      index.semantic.configurations[0].prioritizedFields = fields;
      return index;
    };
    assert.deepEqual(messages(edit({ prioritizedContentFields: [{ fieldName: "body" }] })), ["northbank-semantic uses unknown field body"]);
    assert.deepEqual(messages(edit({ prioritizedContentFields: [{ fieldName: "effectiveDate" }] })), ["effectiveDate is Edm.DateTimeOffset; semantic fields must be text"]);
    assert.deepEqual(messages(edit({ titleField: { fieldName: "sourceUri" } })), ["sourceUri must be searchable and retrievable"]);
    assert.deepEqual(messages(edit({})), ["northbank-semantic needs a title, content or keywords field"]);
  });

  test("names are unique, the default exists, and an index holds at most 100 configurations", () => {
    const index = semanticIndex();
    index.semantic.configurations.push(northbankSemanticConfiguration());
    assert.deepEqual(messages(index), ["duplicate semantic configuration northbank-semantic"]);
    const missing = semanticIndex();
    missing.semantic.defaultConfiguration = "nope";
    assert.deepEqual(messages(missing), ["default configuration nope does not exist"]);
    const many = semanticIndex();
    many.semantic.configurations = Array.from({ length: 101 }, (_, i) => ({ name: `c${i}`, prioritizedFields: { titleField: { fieldName: "title" } } }));
    many.semantic.defaultConfiguration = "c0";
    assert.deepEqual(messages(many), ["at most 100 semantic configurations, got 101"]);
  });
});

describe("semantic queries", () => {
  test("a semantic request is governed and asks for captions and, optionally, answers", () => {
    assert.deepEqual(semanticRequest("  How do I freeze my card? ", "2026-11-28", { answers: 3 }), {
      search: "How do I freeze my card?",
      queryType: "semantic",
      semanticConfiguration: "northbank-semantic",
      captions: "extractive|highlight-false",
      answers: "extractive|count-3",
      filter: governanceFilter("2026-11-28"),
      select: "id,title,chunk,sourceUri,status",
      top: 10,
    });
    const plain = semanticRequest("freeze card", "2026-11-28", { captions: false });
    assert.equal("captions" in plain, false);
    assert.equal("answers" in plain, false);
  });

  test("with a vector it is hybrid plus semantic, with k = 50 so the reranker sees a full window", () => {
    const request = semanticRequest("freeze card", "2026-11-28", { vector: [0.1, 0.2] });
    assert.deepEqual(request.vectorQueries, [{ kind: "vector", vector: [0.1, 0.2], fields: "contentVector", k: 50 }]);
    assert.equal(RERANK_WINDOW, 50);
  });

  test("an empty or * query is refused, and answers and top are bounded", () => {
    assert.throws(() => semanticRequest("*", "2026-11-28"), /needs search text/);
    assert.throws(() => semanticRequest("   ", "2026-11-28"), /needs search text/);
    assert.throws(() => semanticRequest("card", "2026-11-28", { answers: 11 }), /answers must be 0–10/);
    assert.throws(() => semanticRequest("card", "2026-11-28", { top: 51 }), /top must be 1–50/);
    assert.throws(() => semanticRequest("card", "2026-11-28", { vector: [] }), /vector is empty/);
  });
});

describe("reranking is a second stage over the candidates", () => {
  test("reorders the candidates by reranker score, ties by initial rank", () => {
    assert.deepEqual(rerank(["a", "b", "c"], { a: 1.2, b: 3.4, c: 1.2 }), [
      { id: "b", rerankerScore: 3.4, initialRank: 2 },
      { id: "a", rerankerScore: 1.2, initialRank: 1 },
      { id: "c", rerankerScore: 1.2, initialRank: 3 },
    ]);
  });

  test("only the top 50 candidates are reranked: the 51st cannot come back, however good it is", () => {
    const candidates = Array.from({ length: 60 }, (_, i) => `c${i + 1}`);
    const scores = Object.fromEntries(candidates.map((id) => [id, id === "c51" ? 4 : 1]));
    const reranked = rerank(candidates, scores);
    assert.equal(reranked.length, 50);
    assert.equal(reranked.some((r) => r.id === "c51"), false);
  });

  test("a document that no first-stage query found is never in the result", () => {
    assert.deepEqual(rerank(["a", "b"], { a: 0.5, b: 0.4, missing: 4 }).map((r) => r.id), ["a", "b"]);
  });

  test("reranker scores run from 0 to 4", () => {
    assert.throws(() => rerank(["a"], { a: 4.5 }), /from 0 to 4/);
    assert.throws(() => rerank(["a"], {}), /candidate a needs a reranker score/);
    assert.throws(() => rerank(["a"], { a: 1 }, 0), RangeError);
  });
});

describe("reading the response", () => {
  const body = {
    "@search.answers": [{ key: "k1", text: "Freeze your card straight away in the app.", highlights: null, score: 0.94 }],
    value: [
      { id: "k1", sourceUri: "u1", status: "approved", "@search.score": 0.031, "@search.rerankerScore": 3.1, "@search.captions": [{ text: "Freeze your card straight away", highlights: null }] },
      { id: "k2", sourceUri: "u2", status: "approved", "@search.score": 0.016 },
    ],
  };

  test("hits carry both scores and a caption; answers are verbatim passages", () => {
    assert.deepEqual(parseSemantic(body), {
      hits: [
        { id: "k1", sourceUri: "u1", status: "approved", score: 0.031, rerankerScore: 3.1, caption: "Freeze your card straight away" },
        { id: "k2", sourceUri: "u2", status: "approved", score: 0.016, rerankerScore: null, caption: null },
      ],
      answers: [{ key: "k1", text: "Freeze your card straight away in the app.", score: 0.94 }],
    });
    assert.throws(() => parseSemantic({}), /no value array/);
  });

  test("the request goes to the stable search endpoint and errors keep Azure's message", async () => {
    const { http, requests } = fakeHttp(() => ({ status: 200, body }));
    await semanticSearch(http, "https://s", INDEX_NAME, semanticRequest("freeze card", "2026-11-28"));
    assert.equal(requests[0].url, `https://s/indexes/northbank-faq-v1/docs/search?api-version=${SEARCH_API}`);
    assert.equal(requests[0].audience, "search");
    const failing = fakeHttp(() => ({ status: 400, body: { error: { message: "Semantic search is not enabled" } } }));
    await assert.rejects(semanticSearch(failing.http, "https://s", INDEX_NAME, semanticRequest("x", "2026-11-28")), /semantic search failed: 400 Semantic search is not enabled/);
  });
});

describe.runIf(live)("live: semantic ranking on the Northbank index", () => {
  test("adds the configuration in place, then reranks a natural-language question", { timeout: 120_000 }, async () => {
    const env = live!;
    const url = (path = "") => `${env.searchEndpoint}/indexes/${INDEX_NAME}${path}?api-version=${SEARCH_API}`;
    const current = await azureHttp({ method: "GET", url: url(), audience: "search" });
    assert.equal(current.status, 200, "run the step 18 or 27 live test first to create the index");
    const put = await azureHttp({ method: "PUT", url: url(), body: withSemantic(current.body), audience: "search" });
    assert.ok([200, 201, 204].includes(put.status), JSON.stringify(put.body));
    assert.equal((await azureHttp({ method: "POST", url: url("/docs/index"), body: { value: NORTHBANK_DOCUMENTS }, audience: "search" })).status, 200);
    let result = { hits: [] as { sourceUri: string; status: string; rerankerScore: number | null }[], answers: [] as unknown[] };
    for (let i = 0; i < 15 && !result.hits.length; i++) {
      if (i) await new Promise((r) => setTimeout(r, 1000));
      result = await semanticSearch(azureHttp, env.searchEndpoint, INDEX_NAME, semanticRequest("Am I charged if a payment would take me over my overdraft limit?", "2026-11-28", { answers: 1 }));
    }
    assert.match(result.hits[0].sourceUri, /overdraft-fees$/);
    for (const hit of result.hits) {
      assert.equal(hit.status, "approved");
      assert.ok(hit.rerankerScore !== null && hit.rerankerScore >= 0 && hit.rerankerScore <= 4);
    }
  });
});
