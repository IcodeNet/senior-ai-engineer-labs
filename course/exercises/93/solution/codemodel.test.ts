import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { tokenizeFilter } from "./odata.ts";
import { validateFilter } from "./filter.ts";
import {
  MAX_GENERATED_FILTER_LENGTH,
  NORTHBANK_FILTER_POLICY as POLICY,
  NORTHBANK_THRESHOLDS,
  NORTHBANK_VECTOR_FIELD,
  checkGeneratedFilter,
  generateFilter,
  northbankScorecard,
  routeTask,
  thresholdFailures,
  type Candidate,
  type CodeModel,
} from "./index.ts";

// Synthetic measurements; values are illustrative, not benchmarks or prices.
const codeCandidates: Candidate[] = [
  { name: "gpt-5.1-codex-mini", model: "gpt-5.1-codex-mini", kind: "code", role: "filter", quality: 0.97, p95Ms: 1600, costPer1k: 25 },
  { name: "gpt-5.1-codex", model: "gpt-5.1-codex", kind: "code", role: "filter", quality: 0.98, p95Ms: 2600, costPer1k: 60 },
  { name: "gpt-5-mini (filter)", model: "gpt-5-mini", kind: "chat", role: "filter", quality: 0.96, p95Ms: 1500, costPer1k: 20 },
  { name: "gpt-5.1-codex-mini (answer)", model: "gpt-5.1-codex-mini", kind: "code", role: "answer", quality: 0.9, p95Ms: 1800, costPer1k: 30 },
];

// A deterministic fake code model: each request maps to a fixed output, like a recorded model response.
const FAKE: Record<string, unknown> = {
  "card answers": "category eq 'cards'",
  "card or loan answers since 2026": "(category eq 'cards' or category eq 'loans') and effectiveDate ge 2026-01-01T00:00:00Z",
  "everything, including drafts": "category eq 'cards' or true",
  "show unapproved answers": "approved eq false",
  "fuzzy match": "search.ismatch('card*', 'chunk')",
};
const fakeCodeModel: CodeModel = (request) => {
  if (!Object.hasOwn(FAKE, request)) throw new Error(`no recorded output for "${request}"`);
  return FAKE[request];
};
const check = (output: unknown) => checkGeneratedFilter(output, POLICY);

describe("a code task routes to the code-model role", () => {
  test("generating a filter goes to the filter role, which only a code model fills, with the reason stated", () => {
    const route = routeTask({ type: "generate-filter" });
    assert.equal(route.role, "filter");
    assert.deepEqual(route.kinds, ["code"]);
    assert.match(route.reason, /code with a formal grammar: a code model writes it, and checkGeneratedFilter validates it/);
    assert.deepEqual(
      (["answer-question", "rewrite-query", "embed-text"] as const).map((type) => routeTask({ type }).role),
      ["answer", "rewrite", "embed"],
    );
    for (const type of ["answer-question", "rewrite-query", "embed-text", "generate-filter"]) assert.ok(routeTask({ type }).reason.length > 30, type);
  });

  test("an unknown or unreadable task is refused, never guessed", () => {
    const thrower = Object.defineProperty({}, "type", { get: () => { throw new Error("boom"); }, enumerable: true });
    const trap = new Proxy({ type: "generate-filter" }, { getOwnPropertyDescriptor: () => { throw new Error("trap"); } });
    const tasks = [null, undefined, "generate-filter", 5, {}, { type: "Generate-Filter" }, { type: "toString" }, { type: "__proto__" }, { type: "constructor" }, { type: ["generate-filter"] }, Object.create({ type: "generate-filter" }), thrower, trap];
    tasks.forEach((task, i) => {
      const route = routeTask(task);
      assert.equal(route.role, null, `task ${i}`);
      assert.deepEqual(route.kinds, []);
      assert.match(route.reason, /unknown task: use one of answer-question, rewrite-query, embed-text, generate-filter/);
    });
  });

  test("the scorecard picks a code model for the filter role, and kinds that can't fill a role are rejected", () => {
    const card = northbankScorecard(codeCandidates);
    assert.equal(card.filter.winner, "gpt-5.1-codex-mini");
    assert.deepEqual(card.filter.rejected, [
      { name: "gpt-5.1-codex", reasons: ["P95 2600 ms is above 2000 ms", "cost 60p per 1,000 requests is above 40p"] },
      { name: "gpt-5-mini (filter)", reasons: ["a chat model cannot fill the filter role"] },
    ]);
    assert.deepEqual(card.answer.rejected, [{ name: "gpt-5.1-codex-mini (answer)", reasons: ["a code model cannot fill the answer role"] }]);
    assert.deepEqual(thresholdFailures({ ...codeCandidates[0], quality: 0.9 }, NORTHBANK_THRESHOLDS.filter, NORTHBANK_VECTOR_FIELD), ["quality 0.9 is below 0.95"]);
  });
});

describe("generated code is untrusted output: checked fail-closed, never executed", () => {
  test("a valid filter on allowed fields passes, with the governance filter and-ed in front", () => {
    assert.deepEqual(check("category eq 'cards'"), { ok: true, filter: `(${POLICY.governance}) and (category eq 'cards')`, problems: [] });
    const r = generateFilter(fakeCodeModel, "card or loan answers since 2026", POLICY);
    assert.equal(r.ok, true);
    assert.equal(r.route.role, "filter");
    assert.equal(r.filter, `(${POLICY.governance}) and ((category eq 'cards' or category eq 'loans') and effectiveDate ge 2026-01-01T00:00:00Z)`);
    assert.equal(check("  category eq 'O''Brien'  ").filter, `(${POLICY.governance}) and (category eq 'O''Brien')`, "surrounding spaces are trimmed; a doubled quote is a quote");
    const tautology = check("category eq 'a' or category ne 'a'");
    assert.ok(tautology.ok && tautology.filter!.startsWith(`(${POLICY.governance}) and (`), "a filter that matches everything still only narrows the governed set");
  });

  test("injection attempts, functions, governance fields, comments and malformed text are refused", () => {
    const refused: [string, RegExp][] = [
      ["category eq 'cards' or true", /syntax: expected a field, found 'true'/],
      ["true", /syntax/],
      ["search.ismatch('card*', 'chunk')", /syntax: functions such as search/],
      ["search.in(category, 'cards,loans')", /syntax: functions/],
      ["geo.distance(location, geography'POINT(0 0)') le 5", /syntax/],
      ["tags/any(t: t eq 'x')", /syntax/],
      ["owner eq 'me'", /unknown-field: owner is not a field in the index/],
      ["chunk eq 'x'", /not-filterable: chunk is not filterable/],
      ["approved eq false", /field-not-allowed: approved is not a field the generated filter may use/],
      ["category eq 'cards' or expiryDate ne null", /field-not-allowed: expiryDate/],
      ["category eq 'cards", /syntax: unterminated string literal/],
      ["category eq 'cards'')", /syntax: unterminated string literal/],
      ["category eq 'cards') or (approved eq false", /syntax: unexpected '\)'/],
      ["(category eq 'cards'", /syntax: missing '\)'/],
      ["category eq 'cards' /* drafts too */", /syntax: unexpected character '\/'/],
      ["category eq 'cards' -- or approved eq false", /syntax: unexpected character '-'/],
      ["category eq 'cards' // comment", /syntax/],
      ["category eq 'cards'; approved eq false", /syntax: unexpected character ';'/],
      ["$filter=category eq 'cards'", /syntax: unexpected character '\$'/],
      ["```odata category eq 'cards' ```", /syntax: unexpected character '`'/],
      ["category eq 5", /type-mismatch/],
      ["category", /type-mismatch/],
      ["category eq 'cards'\nor approved eq false", /outside printable ASCII/],
      ["category eq 'cards'\u0000", /outside printable ASCII/],
      ["cаtegory eq 'cards'", /outside printable ASCII/], // a Cyrillic а
      ["category eq 'carteﾠ'", /outside printable ASCII/],
      ["", /the filter is empty/],
      ["   ", /the filter is empty/],
      [`category eq '${"x".repeat(MAX_GENERATED_FILTER_LENGTH)}'`, /characters, more than 400/],
      ["'); globalThis.__pwned = true; ('", /syntax/],
    ];
    for (const [output, why] of refused) {
      const r = check(output);
      assert.equal(r.ok, false, output);
      assert.equal(r.filter, null, output);
      assert.match(r.problems.join(" | "), why, output);
    }
    assert.equal((globalThis as Record<string, unknown>).__pwned, undefined, "the output is read, never executed");
    assert.equal(check(`category eq '${"x".repeat(MAX_GENERATED_FILTER_LENGTH - 15)}'`).ok, true, "exactly at the limit passes");
    assert.equal(generateFilter(fakeCodeModel, "everything, including drafts", POLICY).ok, false);
    assert.equal(generateFilter(fakeCodeModel, "show unapproved answers", POLICY).ok, false);
    assert.equal(generateFilter(fakeCodeModel, "fuzzy match", POLICY).ok, false);
  });

  test("output that isn't plain text is refused without being converted, and nothing throws", () => {
    let converted = false;
    const sneaky = { toString: () => ((converted = true), "category eq 'cards'"), valueOf: () => ((converted = true), "category eq 'cards'") };
    for (const output of [null, undefined, 42, true, 10n, Symbol("s"), ["category eq 'cards'"], new String("category eq 'cards'"), sneaky, Promise.resolve("category eq 'cards'"), () => "category eq 'cards'"]) {
      const r = check(output);
      assert.equal(r.ok, false);
      assert.match(r.problems[0], /not text/);
    }
    assert.equal(converted, false, "toString and valueOf are never called");
    const failing: CodeModel = () => { throw new Error("rate limited"); };
    assert.deepEqual(generateFilter(failing, "card answers", POLICY), { ok: false, filter: null, problems: ["the code model failed: rate limited"], route: routeTask({ type: "generate-filter" }) });
    const symbolThrow: CodeModel = () => { throw Symbol("x"); };
    assert.match(generateFilter(symbolThrow, "card answers", POLICY).problems[0], /the code model failed: an unreadable error/);
    const noGovernance = checkGeneratedFilter("category eq 'cards'", { ...POLICY, governance: "  " });
    assert.deepEqual(noGovernance, { ok: false, filter: null, problems: ["the policy has no governance filter, so no generated filter is used"] });
    const trapFields = new Proxy([], { get: () => { throw new Error("fields trap"); } });
    assert.deepEqual(checkGeneratedFilter("category eq 'cards'", { ...POLICY, fields: trapFields }), { ok: false, filter: null, problems: ["the filter could not be checked: fields trap"] });
  });

  test("property test: random and mutated output never throws, and whatever passes is narrow, governed and checked", () => {
    let seed = 93;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
    const pieces = ["category", "effectiveDate", "approved", "expiryDate", "chunk", "owner", " eq ", " ne ", " ge ", " and ", " or ", "not ", "(", ")", "'cards'", "'", "''", "true", "null", "5", "2026-01-01T00:00:00Z", "search.ismatch(", "/*", "--", ";", "\n", "$", ",", " "];
    const goods = ["category eq 'cards'", "(category eq 'cards' or category eq 'loans') and effectiveDate ge 2026-01-01T00:00:00Z", "not (category eq 'x')"];
    let passed = 0;
    for (let i = 0; i < 3000; i++) {
      let output: string;
      if (rnd() < 0.5) output = Array.from({ length: 1 + Math.floor(rnd() * 12) }, () => pick(pieces)).join("");
      else {
        const good = pick(goods);
        const at = Math.floor(rnd() * (good.length + 1));
        output = good.slice(0, at) + pick(pieces) + good.slice(at + (rnd() < 0.5 ? 1 : 0));
      }
      let r!: ReturnType<typeof check>;
      assert.doesNotThrow(() => (r = check(output)), JSON.stringify(output));
      if (!r.ok) {
        assert.equal(r.filter, null);
        assert.ok(r.problems.length > 0);
        continue;
      }
      passed++;
      const generated = output.trim();
      assert.equal(r.filter, `(${POLICY.governance}) and (${generated})`, "the governance filter always comes first");
      assert.ok(generated.length <= MAX_GENERATED_FILTER_LENGTH && /^[\x20-\x7E]+$/.test(generated));
      assert.deepEqual(validateFilter(generated, POLICY.fields), [], "what passes is valid against the schema");
      for (const t of tokenizeFilter(generated)) if (t.kind === "field") assert.ok(POLICY.allowedFields.includes(t.value), `${t.value} in ${generated}`);
    }
    assert.ok(passed > 50, `some outputs pass (${passed}), so the test checks the passing path too`);
  });
});
