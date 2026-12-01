import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { NORTHBANK_FILTER_POLICY as POLICY, checkGeneratedFilter, filterPolicyProblems } from "./index.ts";

describe("the server's own filter policy is checked too, and problems read once", () => {
  test("the Northbank policy passes at startup", () => {
    assert.deepEqual(filterPolicyProblems(POLICY), []);
  });

  test("a governance filter that fails the checker refuses every generated filter", () => {
    for (const governance of ["true) or (true", "approved eq true or", "secret eq 'x'", "search.ismatch('x')", "chunk eq 'a'", "approved eq 'yes'"]) {
      const policy = { ...POLICY, governance };
      const problems = filterPolicyProblems(policy);
      assert.ok(problems.length > 0 && problems.every((p) => p.startsWith("the policy's governance filter is invalid, so no generated filter is used: ")), governance);
      const r = checkGeneratedFilter("category eq 'cards'", policy);
      assert.deepEqual(r, { ok: false, filter: null, problems }, governance);
    }
    assert.deepEqual(filterPolicyProblems({ ...POLICY, governance: "" }), ["the policy has no governance filter, so no generated filter is used"]);
    assert.deepEqual(filterPolicyProblems({ ...POLICY, fields: "x" } as never), ["the filter policy must have fields and allowedFields lists"]);
    assert.deepEqual(filterPolicyProblems(null as never), ["the filter policy must have fields and allowedFields lists"]);
    const thrower = () => { throw new Error("trap"); };
    const trap = new Proxy({}, { get: thrower, getOwnPropertyDescriptor: thrower, has: thrower });
    assert.deepEqual(filterPolicyProblems(trap as never), ["the filter policy can't be read: trap"]);
  });

  test("the policy is read once: a governance getter that changes value can't change the filter that is sent", () => {
    let reads = 0;
    const flipping = { fields: POLICY.fields, allowedFields: POLICY.allowedFields, get governance() { reads++; return reads === 1 ? POLICY.governance : "approved eq false"; } };
    const r = checkGeneratedFilter("category eq 'cards'", flipping);
    assert.deepEqual(r, { ok: true, filter: `(${POLICY.governance}) and (category eq 'cards')`, problems: [] });
    assert.equal(reads, 1, "governance is read once");
    let first = true;
    const flippingFields = { ...POLICY, get allowedFields() { const value = first ? ["category"] : ["approved"]; first = false; return value; } };
    assert.equal(checkGeneratedFilter("approved eq false", flippingFields).ok, false, "allowedFields is read once");
    reads = 0;
    const turnsBad = { ...POLICY, get governance() { reads++; return reads === 1 ? "" : POLICY.governance; } };
    assert.deepEqual(filterPolicyProblems(turnsBad), ["the policy has no governance filter, so no generated filter is used"]);
    assert.equal(reads, 1);
    const inherited = Object.create({ governance: POLICY.governance, fields: POLICY.fields, allowedFields: POLICY.allowedFields });
    assert.equal(checkGeneratedFilter("category eq 'cards'", inherited).ok, false, "only the policy's own properties count");
  });

  test("a checker problem names its rule once", () => {
    const r = checkGeneratedFilter("category eq 'cards' or true", POLICY);
    assert.equal(r.ok, false);
    assert.ok(r.problems.every((p) => !/^(\w[\w-]*): \1: /.test(p)), r.problems.join(" | "));
    assert.match(r.problems[0], /^syntax: expected a field, found 'true'$/);
    assert.match(checkGeneratedFilter("secret eq 'x'", POLICY).problems[0], /^unknown-field: secret is not a field in the index$/);
  });
});
