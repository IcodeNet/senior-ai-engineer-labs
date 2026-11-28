import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { SEARCH_API, azureHttp, fakeEnv, fakeHttp, live } from "./azure.ts";
import { FIXTURES, QUESTIONS } from "./bakeoff.ts";
import { INDEX_NAME, NORTHBANK_DOCUMENTS, governanceFilter } from "./northbank.ts";
import { embedTexts, vectorMergeActions, withSemantic } from "./retrieval.ts";
import { MODES, bakeOff, bakeOffTable, fixtureRankings, liveRankings, reciprocalRankAtK, slugOf, winner, type Rankings } from "./index.ts";

const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
const offline = (): Rankings => Object.fromEntries(QUESTIONS.map((q) => [q.id, fixtureRankings(FIXTURES[q.id])]));

describe("the metric: MRR@5", () => {
  test("slugs come from chunk keys and from source URIs", () => {
    assert.equal(slugOf("overdraft-fees#1"), "overdraft-fees");
    assert.equal(slugOf("https://support.northbank.example/faq/isa-allowance"), "isa-allowance");
    assert.throws(() => slugOf(""), RangeError);
  });

  test("reciprocal rank is 1 / position of the first relevant result in the top k, else 0", () => {
    assert.equal(reciprocalRankAtK(["a", "b", "c"], ["a"]), 1);
    assert.equal(reciprocalRankAtK(["x", "b", "a"], ["a", "b"]), 1 / 2);
    assert.equal(reciprocalRankAtK(["x", "y", "z", "w", "v", "a"], ["a"]), 0, "rank 6 is outside the top 5");
    assert.equal(reciprocalRankAtK(["x", "y", "a"], ["a"], 2), 0);
    assert.throws(() => reciprocalRankAtK(["a"], []), /at least one relevant answer/);
    assert.throws(() => reciprocalRankAtK(["a"], ["a"], 0), RangeError);
  });
});

describe("the offline bake-off", () => {
  test("hybrid fuses both lists and semantic reranks the fused candidates", () => {
    const q02 = fixtureRankings(FIXTURES.q02);
    assert.equal(q02.bm25[0], "chargeback-disputes", "BM25 matches the word 'payment' in the wrong answer");
    assert.equal(q02.vector[0], "overdraft-fees");
    assert.equal(q02.hybrid[0], "overdraft-fees");
    assert.equal(q02["hybrid+semantic"][0], "overdraft-fees");
    const q01 = fixtureRankings(FIXTURES.q01);
    assert.equal(q01.vector[0], "international-payments", "the vector mode misses the exact phone-number question");
    assert.equal(q01.hybrid[0], "card-lost-or-stolen");
  });

  test("every mode is scored on the same ten labelled questions", () => {
    const result = bakeOff(QUESTIONS, offline());
    assert.equal(result.k, 5);
    assert.equal(result.questions, 10);
    assert.deepEqual(result.results.map((r) => r.mode), [...MODES]);
    const mrr = Object.fromEntries(result.results.map((r) => [r.mode, r.mrr]));
    close(mrr.bm25, 0.65);
    close(mrr.vector, 2 / 3);
    close(mrr.hybrid, 0.85);
    close(mrr["hybrid+semantic"], 0.9);
    assert.equal(winner(result), "hybrid+semantic");
  });

  test("per-question ranks show where each mode fails", () => {
    const ranks = Object.fromEntries(bakeOff(QUESTIONS, offline()).results.map((r) => [r.mode, r.firstRelevant]));
    assert.deepEqual(ranks.bm25, [1, 3, 3, 1, 3, 1, 1, 1, 2, null]);
    assert.deepEqual(ranks.vector, [3, 1, 1, 1, 1, 2, 3, 2, 1, null]);
    assert.deepEqual(ranks.hybrid, [1, 1, 1, 1, 2, 1, 1, 1, 1, null]);
    assert.deepEqual(ranks["hybrid+semantic"], [1, 1, 1, 1, 1, 1, 1, 1, 1, null]);
  });

  test("reranking cannot rescue a question when neither first-stage query found the answer", () => {
    const q10 = fixtureRankings(FIXTURES.q10);
    assert.equal(q10["hybrid+semantic"].includes("chargeback-disputes"), false);
    assert.deepEqual(bakeOff(QUESTIONS, offline()).results.map((r) => r.found), [9, 9, 9, 9]);
  });

  test("ties go to the cheaper mode, and missing results are an error", () => {
    const same: Rankings = { q: { bm25: ["a"], vector: ["a"], hybrid: ["a"], "hybrid+semantic": ["a"] } };
    assert.equal(winner(bakeOff([{ id: "q", question: "?", kind: "exact", relevant: ["a"] }], same)), "bm25");
    assert.throws(() => bakeOff(QUESTIONS, {}), /no bm25 results for q01/);
    assert.throws(() => bakeOff([], offline()), RangeError);
  });

  test("the table reports MRR@k and coverage per mode", () => {
    assert.equal(
      bakeOffTable(bakeOff(QUESTIONS, offline())),
      [
        "| Mode | MRR@5 | Found in top 5 |",
        "|---|---|---|",
        "| bm25 | 0.650 | 9/10 |",
        "| vector | 0.667 | 9/10 |",
        "| hybrid | 0.850 | 9/10 |",
        "| hybrid+semantic | 0.900 | 9/10 |",
      ].join("\n"),
    );
  });
});

describe("the live bake-off, against a fake service", () => {
  const vec = [1, 0, 0, 0];
  const hit = (slug: string, status = "approved") => ({ id: slug, sourceUri: `https://support.northbank.example/faq/${slug}`, status });

  test("one embedding call, then four governed requests per question", async () => {
    const { http, requests } = fakeHttp((r) => {
      if (r.audience === "openai") return { status: 200, body: { data: (r.body as { input: string[] }).input.map((_, index) => ({ index, embedding: vec })) } };
      return { status: 200, body: { value: [hit("isa-allowance")] } };
    });
    const rankings = await liveRankings(http, fakeEnv, INDEX_NAME, QUESTIONS.slice(0, 2), "2026-11-28");
    assert.deepEqual(rankings.q01, { bm25: ["isa-allowance"], vector: ["isa-allowance"], hybrid: ["isa-allowance"], "hybrid+semantic": ["isa-allowance"] });
    assert.equal(requests.filter((r) => r.audience === "openai").length, 1);
    const searches = requests.filter((r) => r.audience === "search");
    assert.equal(searches.length, 8);
    for (const r of searches) {
      assert.equal(r.url, `${fakeEnv.searchEndpoint}/indexes/${INDEX_NAME}/docs/search?api-version=${SEARCH_API}`);
      assert.equal((r.body as { filter: string }).filter, governanceFilter("2026-11-28"));
    }
    const [bm25, vector, hybrid, semantic] = searches.slice(0, 4).map((r) => r.body as Record<string, unknown>);
    assert.equal("vectorQueries" in bm25, false);
    assert.equal("search" in vector, false);
    assert.ok("search" in hybrid && "vectorQueries" in hybrid && !("queryType" in hybrid));
    assert.equal(semantic.queryType, "semantic");
  });

  test("a hit that is not approved stops the run", async () => {
    const { http } = fakeHttp((r) =>
      r.audience === "openai"
        ? { status: 200, body: { data: [{ index: 0, embedding: vec }] } }
        : { status: 200, body: { value: [hit("overdraft-fees-2027", "draft")] } },
    );
    await assert.rejects(liveRankings(http, fakeEnv, INDEX_NAME, QUESTIONS.slice(0, 1), "2026-11-28"), /governance breach: bm25 returned .*overdraft-fees-2027 with status draft/);
  });
});

describe.runIf(live)("live: the bake-off on the Northbank index", () => {
  test("BM25, vector, hybrid and hybrid plus semantic on the labelled questions", { timeout: 300_000 }, async () => {
    const env = live!;
    const url = (path = "") => `${env.searchEndpoint}/indexes/${INDEX_NAME}${path}?api-version=${SEARCH_API}`;
    const current = await azureHttp({ method: "GET", url: url(), audience: "search" });
    assert.equal(current.status, 200, "run the step 27 live test first to create the vector index");
    const put = await azureHttp({ method: "PUT", url: url(), body: withSemantic(current.body), audience: "search" });
    assert.ok([200, 201, 204].includes(put.status), JSON.stringify(put.body));
    assert.equal((await azureHttp({ method: "POST", url: url("/docs/index"), body: { value: NORTHBANK_DOCUMENTS }, audience: "search" })).status, 200);
    const vectors = await embedTexts(azureHttp, env, NORTHBANK_DOCUMENTS.map((d) => `${d.title}\n${d.chunk}`));
    assert.equal((await azureHttp({ method: "POST", url: url("/docs/index"), body: { value: vectorMergeActions(NORTHBANK_DOCUMENTS, vectors) }, audience: "search" })).status, 200);
    await new Promise((r) => setTimeout(r, 3000));
    const result = bakeOff(QUESTIONS, await liveRankings(azureHttp, env, INDEX_NAME, QUESTIONS, "2026-11-28"));
    console.log(`\n${bakeOffTable(result)}\nWinner: ${winner(result)}`);
    for (const r of result.results) assert.ok(r.mrr >= 0 && r.mrr <= 1);
  });
});
