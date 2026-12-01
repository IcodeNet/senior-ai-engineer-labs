import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { NORTHBANK_PRIVATE_PLAN, privatePlanProblems, type PrivatePlan } from "./index.ts";

// The doc comment's promise, field by field: a wrong-typed field is a finding (invalid-plan, or that field's own rule),
// and `name` is display-only, falling back to the list position.
const loose = (change: (p: Record<string, any>) => void): PrivatePlan => {
  const p = structuredClone(NORTHBANK_PRIVATE_PLAN) as unknown as Record<string, any>;
  change(p);
  return p as unknown as PrivatePlan;
};
const rules = (p: PrivatePlan) => privatePlanProblems(p).map((f) => f.rule);

describe("wrong-typed fields, as the doc comment describes them", () => {
  test("a wrong-typed field gives a finding, under invalid-plan or the field's own rule", () => {
    assert.deepEqual(rules(NORTHBANK_PRIVATE_PLAN), []);
    assert.ok(rules(loose((p) => (p.service.disableLocalAuth = "true"))).includes("keys-enabled"), "its own rule");
    assert.ok(rules(loose((p) => (p.service.publicNetworkAccess = false))).includes("public-network"), "its own rule");
    assert.ok(rules(loose((p) => (p.outbound = { storageBlob: "true", azureOpenAI: true }))).includes("invalid-plan"));
    assert.ok(rules(loose((p) => (p.service.identity = 5))).includes("invalid-plan"));
    assert.ok(rules(loose((p) => (p.sharedPrivateLinks = null))).includes("invalid-plan"));
    assert.ok(rules(loose((p) => (p.sharedPrivateLinks[0].resourceType = 5))).length > 0);
  });

  test("name is display-only: a wrong-typed name gives no finding, and findings fall back to the list position", () => {
    assert.deepEqual(rules(loose((p) => (p.privateEndpoints[0].name = 7))), []);
    assert.deepEqual(rules(loose((p) => (p.sharedPrivateLinks[0].name = { not: "a string" }))), []);
    const findings = privatePlanProblems(loose((p) => {
      p.sharedPrivateLinks[0].name = 7;
      p.sharedPrivateLinks[0].status = "Pending";
    }));
    assert.ok(findings.some((f) => f.rule === "shared-private-link-not-approved" && /sharedPrivateLinks\[0\]/.test(f.message)), JSON.stringify(findings));
  });
});
