import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { SEARCH_API, azureHttp, fakeHttp, live } from "./azure.ts";
import { INDEX_NAME, NORTHBANK_DOCUMENTS, governanceFilter, withGovernance } from "./northbank.ts";
import { MAX_IN_VALUES, SELECT, assertGovernedHits, clauseToOData, governedQuery, governedSearch, isGoverned, odataString, serverAsOf } from "./index.ts";

const NOW = new Date("2026-11-28T15:30:00Z");
const GOV = governanceFilter("2026-11-28");

describe("the governance date comes from the server's clock", () => {
  test("serverAsOf is the UTC date of now, and a bad clock value is refused", () => {
    assert.equal(serverAsOf(NOW), "2026-11-28");
    assert.equal(serverAsOf(new Date("2026-11-28T23:59:59-05:00")), "2026-11-29");
    assert.throws(() => serverAsOf(new Date("nope")), TypeError);
  });

  test("a caller cannot choose the date, the status or the parser", () => {
    assert.throws(() => governedQuery({ search: "overdraft", asOf: "2027-06-01" }, NOW), /unknown query option: asOf/);
    assert.throws(() => governedQuery({ search: "overdraft", includeDrafts: true }, NOW), /unknown query option: includeDrafts/);
    assert.throws(() => governedQuery({ search: "overdraft", queryType: "full" }, NOW), /unknown query option: queryType/);
    assert.throws(() => governedQuery({ search: "overdraft", select: "id" }, NOW), /unknown query option: select/);
  });
});

describe("caller clauses can only narrow", () => {
  test("no filter, or an empty list, gives exactly the governance filter", () => {
    assert.deepEqual(governedQuery({ search: "isa allowance" }, NOW), { search: "isa allowance", queryType: "simple", filter: GOV, select: SELECT, top: 5, count: true });
    assert.equal(governedQuery({ search: "isa", filter: [] }, NOW).filter, GOV);
  });

  test("clauses are joined to the governance filter with and, each in its own parentheses", () => {
    const filter = governedQuery({ search: "fees", filter: [{ field: "sourceUri", op: "ne", value: "u1" }, { field: "id", op: "in", values: ["a", "b"] }] }, NOW).filter;
    assert.equal(filter, `(${GOV}) and (sourceUri ne 'u1') and (search.in(id, 'a|b', '|'))`);
    assert.ok(isGoverned(filter, "2026-11-28"));
  });

  test("raw OData text is refused, including search.ismatch and empty strings", () => {
    for (const filter of ["status eq 'draft'", "search.ismatch('*')", "", "true"]) {
      assert.throws(() => governedQuery({ search: "x", filter }, NOW), /raw OData filters are not accepted/);
    }
    assert.throws(() => governedQuery({ search: "x", filter: { field: "id" } }, NOW), /list of clauses/);
  });

  test("governance fields and functions are not on the allow-list", () => {
    assert.throws(() => clauseToOData({ field: "status", op: "eq", value: "draft" }), /status cannot be filtered/);
    assert.throws(() => clauseToOData({ field: "expiryDate", op: "eq", value: "x" }), /expiryDate cannot be filtered/);
    assert.throws(() => clauseToOData({ field: "search.ismatch('*')", op: "eq", value: "x" }), /cannot be filtered/);
    assert.throws(() => clauseToOData({ field: "constructor", op: "eq", value: "x" }), /cannot be filtered/);
    assert.throws(() => clauseToOData({ field: "id", op: "ne", value: "x" }), /operator ne is not allowed on id/);
    assert.throws(() => clauseToOData({ field: "id", op: "or" as "eq", value: "x" }), /operator or is not allowed/);
  });

  test("injection through a value stays inside one string literal", () => {
    assert.equal(odataString("it's"), "'it''s'");
    const attack = "x') or (status eq 'draft";
    assert.equal(clauseToOData({ field: "sourceUri", op: "eq", value: attack }), "sourceUri eq 'x'') or (status eq ''draft'");
    const ismatch = "x' or search.ismatch('*') or 'a";
    const filter = governedQuery({ search: "x", filter: [{ field: "sourceUri", op: "eq", value: ismatch }] }, NOW).filter;
    assert.ok(isGoverned(filter, "2026-11-28"), "the escaped value is still a single literal");
  });

  test("in clauses are bounded and cannot smuggle a delimiter", () => {
    assert.throws(() => clauseToOData({ field: "id", op: "in", values: [] }), /at least one value/);
    assert.throws(() => clauseToOData({ field: "id", op: "in", values: ["a|b"] }), /delimiter/);
    assert.throws(() => clauseToOData({ field: "id", op: "in", values: Array.from({ length: MAX_IN_VALUES + 1 }, (_, i) => `d${i}`) }), RangeError);
    assert.equal(clauseToOData({ field: "id", op: "in", values: ["o'brien"] }), "search.in(id, 'o''brien', '|')");
  });

  test("search text and top are validated", () => {
    assert.throws(() => governedQuery({ search: "  " }, NOW), /search text is required/);
    assert.throws(() => governedQuery({ search: "x", top: 51 }, NOW), RangeError);
    assert.throws(() => governedQuery("search=*", NOW), TypeError);
  });
});

describe("the last gate before sending", () => {
  test("string concatenation can be escaped by a caller's parenthesis; the gate catches it", () => {
    const widened = withGovernance("sourceUri eq 'x') or (true", "2026-11-28");
    assert.equal(widened, `(${GOV}) and (sourceUri eq 'x') or (true)`);
    assert.equal(isGoverned(widened, "2026-11-28"), false);
  });

  test("only the exact governance filter for today, first and joined by and, passes", () => {
    assert.ok(isGoverned(GOV, "2026-11-28"));
    assert.ok(isGoverned(`(${GOV}) and (sourceUri eq 'a)b')`, "2026-11-28"), "a parenthesis inside a literal is fine");
    assert.equal(isGoverned(governanceFilter("2027-06-01"), "2026-11-28"), false, "tomorrow's date is a different filter");
    assert.equal(isGoverned(`(${GOV}) or (status eq 'draft')`, "2026-11-28"), false);
    assert.equal(isGoverned(`(${GOV}) and (search.ismatch('*')) or true`, "2026-11-28"), false);
    assert.equal(isGoverned(`(${GOV}) and (id eq 'x'`, "2026-11-28"), false);
    assert.equal(isGoverned(`(status eq 'draft') and (${GOV})`, "2026-11-28"), false);
    assert.equal(isGoverned("", "2026-11-28"), false);
    assert.equal(isGoverned(`(${GOV}) and 'x'`, "2026-11-28"), false);
  });
});

describe("defence in depth on results", () => {
  const hit = (sourceUri: string, status: "approved" | "draft" | "retired", effectiveDate: string, expiryDate: string | null = null) => ({ id: sourceUri, sourceUri, status, effectiveDate, expiryDate });

  test("a draft, retired, future or expired hit fails the whole result", () => {
    const ok = hit("ok", "approved", "2026-01-01T00:00:00Z");
    assert.deepEqual(assertGovernedHits([ok], "2026-11-28"), [ok]);
    assert.throws(() => assertGovernedHits([ok, hit("d", "draft", "2026-01-01T00:00:00Z")], "2026-11-28"), /ungoverned hits: d/);
    assert.throws(() => assertGovernedHits([hit("f", "approved", "2027-02-01T00:00:00Z")], "2026-11-28"), /f/);
    assert.throws(() => assertGovernedHits([hit("e", "approved", "2023-01-01T00:00:00Z", "2025-12-31T00:00:00Z")], "2026-11-28"), /e/);
  });

  test("governedSearch refuses an ungoverned request before any network call, and checks what comes back", async () => {
    const { http, requests } = fakeHttp(() => ({ status: 200, body: { value: [hit("d", "draft", "2026-01-01T00:00:00Z")] } }));
    const request = governedQuery({ search: "fees" }, NOW);
    await assert.rejects(governedSearch(http, "https://s", INDEX_NAME, { ...request, filter: "status eq 'draft'" }, NOW), /refusing an ungoverned request/);
    assert.equal(requests.length, 0);
    await assert.rejects(governedSearch(http, "https://s", INDEX_NAME, request, NOW), /ungoverned hits: d/);
    assert.equal(requests[0].url, `https://s/indexes/${INDEX_NAME}/docs/search?api-version=${SEARCH_API}`);
  });
});

describe.runIf(live)("live: no draft reaches the caller", () => {
  test("a query aimed at the draft and the future answer returns only governed hits", { timeout: 60_000 }, async () => {
    const env = live!;
    const load = await azureHttp({ method: "POST", url: `${env.searchEndpoint}/indexes/${INDEX_NAME}/docs/index?api-version=${SEARCH_API}`, body: { value: NORTHBANK_DOCUMENTS }, audience: "search" });
    assert.equal(load.status, 200, "run the step 18 live test first to create the index");
    await new Promise((r) => setTimeout(r, 2000));
    const hits = await governedSearch(azureHttp, env.searchEndpoint, INDEX_NAME, governedQuery({ search: "draft overdraft 2027 Easy Saver rate", top: 20 }, NOW), NOW);
    assert.ok(hits.length > 0);
    assert.ok(hits.every((h) => !/overdraft-fees-2027|savings-rate-2027|paper-statements/.test(h.sourceUri)));
  });
});
