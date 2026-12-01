import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FOUNDRY, NORTHBANK_FOUNDRY_PLAN, foundryPlanProblems, type FoundryPlan } from "./index.ts";

const plan = (change: (p: Record<string, any>) => void): FoundryPlan => {
  const p = structuredClone(NORTHBANK_FOUNDRY_PLAN) as unknown as Record<string, any>;
  change(p);
  return p as unknown as FoundryPlan;
};
const rules = (p: FoundryPlan) => foundryPlanProblems(p).map((f) => f.rule);

describe("the validator checks a snapshot of the plan", () => {
  test("a symbol or non-enumerable key is a finding, where a plain JSON plan can't have one", () => {
    assert.deepEqual(rules(NORTHBANK_FOUNDRY_PLAN), []);
    assert.deepEqual(rules(plan((p) => Object.defineProperty(p.connections[0], "useWorkspaceManagedIdentity", { value: true, enumerable: false }))), ["unknown-field"]);
    assert.deepEqual(rules(plan((p) => Object.defineProperty(p.account, "publicNetworkAccess", { value: "Enabled", enumerable: false }))), ["unknown-field"]);
    assert.deepEqual(rules(plan((p) => (p.connections[0][Symbol("credentials")] = { key: "x" }))), ["unknown-field"]);
    assert.deepEqual(rules(plan((p) => (p.roleAssignments.extra = "x"))), ["unknown-field"], "an extra key on a list");
    assert.match(foundryPlanProblems(plan((p) => (p.connections[0][Symbol("x")] = 1)))[0].message, /plan\.connections\[0\] has a symbol or non-enumerable key/);
  });

  test("each property is read once, so a getter can't show one check one value and another check another", () => {
    const reads: Record<string, number> = {};
    const counted = plan((p) => {
      for (const key of ["category", "authType", "target", "audience", "name"]) {
        const value = p.connections[0][key];
        Object.defineProperty(p.connections[0], key, { enumerable: true, get: () => ((reads[key] = (reads[key] ?? 0) + 1), value) });
      }
    });
    assert.deepEqual(rules(counted), []);
    assert.deepEqual(reads, { category: 1, authType: 1, target: 1, audience: 1, name: 1 });
    let n = 0;
    const flipping = plan((p) => Object.defineProperty(p.connections[0], "name", { enumerable: true, get: () => (n++ === 0 ? "northbank-kb-mcp" : "x") }));
    assert.deepEqual(rules(flipping), [], "the one value read is the one checked");
  });

  test("a hole in a list is refused like a missing element, and a cycle is unreadable", () => {
    const holes = plan((p) => (p.roleAssignments = [p.roleAssignments[0], , p.roleAssignments[1]]));
    assert.deepEqual(rules(holes), ["invalid-plan"]);
    const cyclic = plan((p) => (p.account.self = p.account));
    assert.deepEqual(foundryPlanProblems(cyclic), [{ rule: "invalid-plan", severity: "error", message: "plan could not be read: the plan refers to itself or is nested too deeply" }]);
  });

  test("an encoded api%2Dversion isn't taken for api-version", () => {
    const good = `https://srch-saiel.search.windows.net/knowledgebases/northbank-kb/mcp?api-version=${FOUNDRY.knowledgeBaseMcpApiVersion}`;
    for (const target of [good.replace("api-version", "api%2Dversion"), good.replace("api-version", "api%2dversion"), good.replace(FOUNDRY.knowledgeBaseMcpApiVersion, "2026%2D11-01-preview")])
      assert.deepEqual(rules(plan((p) => (p.connections[0].target = target))), ["wrong-target"], target);
  });
});

/** The Bicep file's resources, each with its type, API version and body, read with a small brace-matching parser. */
function bicepResources(text: string): { symbol: string; type: string; version: string; body: string }[] {
  const out: { symbol: string; type: string; version: string; body: string }[] = [];
  const head = /^resource (\w+) '([^'@]+)@([^']+)'(?: existing)? = \{/gm;
  for (let m = head.exec(text); m; m = head.exec(text)) {
    let depth = 0;
    let end = m.index + m[0].length - 1;
    for (; end < text.length; end++) {
      if (text[end] === "{") depth++;
      if (text[end] === "}" && --depth === 0) break;
    }
    out.push({ symbol: m[1], type: m[2], version: m[3], body: text.slice(m.index + m[0].length, end) });
  }
  return out;
}
const line = (body: string, key: string) => new RegExp(`^\\s*${key}: (.+)$`, "m").exec(body)?.[1].trim();

describe("the Bicep file declares the plan, resource by resource", () => {
  const bicep = readFileSync(new URL("./foundry-project.bicep", import.meta.url), "utf8");
  const resources = bicepResources(bicep);
  const byType = (type: string) => resources.filter((r) => r.type === type);

  test("exactly these resources, with these API versions", () => {
    assert.deepEqual(foundryPlanProblems(NORTHBANK_FOUNDRY_PLAN), [], "the plan the Bicep mirrors passes");
    assert.deepEqual(
      resources.map((r) => `${r.symbol} ${r.type}@${r.version}`),
      [
        "account Microsoft.CognitiveServices/accounts@2025-06-01",
        "project Microsoft.CognitiveServices/accounts/projects@2025-06-01",
        "search Microsoft.Search/searchServices@2023-11-01",
        "kbConnection Microsoft.CognitiveServices/accounts/projects/connections@2025-10-01-preview",
        "projectReadsSearch Microsoft.Authorization/roleAssignments@2022-04-01",
        "builderUsesFoundry Microsoft.Authorization/roleAssignments@2022-04-01",
      ],
    );
  });

  test("the account and the project each carry the plan's own values", () => {
    assert.deepEqual(foundryPlanProblems(NORTHBANK_FOUNDRY_PLAN), [], "the plan the Bicep mirrors passes");
    const [account] = byType("Microsoft.CognitiveServices/accounts");
    const plan = NORTHBANK_FOUNDRY_PLAN.account;
    assert.equal(line(account.body, "kind"), `'${plan.kind}'`);
    assert.equal(line(account.body, "sku"), `{ name: '${plan.sku}' }`);
    assert.equal(line(account.body, "identity"), `{ type: '${plan.identity}' }`);
    assert.equal(line(account.body, "allowProjectManagement"), String(plan.allowProjectManagement));
    assert.equal(line(account.body, "disableLocalAuth"), String(plan.disableLocalAuth));
    assert.match(line(account.body, "customSubDomainName") ?? "", /^accountName\b/);
    const [project] = byType("Microsoft.CognitiveServices/accounts/projects");
    assert.equal(line(project.body, "name"), `'${NORTHBANK_FOUNDRY_PLAN.project.name}'`);
    assert.equal(line(project.body, "identity"), `{ type: '${NORTHBANK_FOUNDRY_PLAN.project.identity}' }`);
  });

  test("the one connection matches the plan's connection, with no credentials", () => {
    assert.deepEqual(foundryPlanProblems(NORTHBANK_FOUNDRY_PLAN), [], "the plan the Bicep mirrors passes");
    const [kb] = byType("Microsoft.CognitiveServices/accounts/projects/connections");
    const c = NORTHBANK_FOUNDRY_PLAN.connections[0];
    assert.equal(line(kb.body, "name"), `'${c.name}'`);
    assert.equal(line(kb.body, "category"), `'${c.category}'`);
    assert.equal(line(kb.body, "authType"), `'${c.authType}'`);
    assert.equal(line(kb.body, "audience"), `'${c.audience}'`);
    assert.equal(line(kb.body, "isSharedToAll"), String(c.isSharedToAll));
    assert.match(line(kb.body, "target") ?? "", new RegExp(`/mcp\\?api-version=${FOUNDRY.knowledgeBaseMcpApiVersion}'$`));
    assert.equal(line(kb.body, "credentials"), undefined);
  });

  test("two role assignments: the plan's roles, scopes and principals", () => {
    assert.deepEqual(foundryPlanProblems(NORTHBANK_FOUNDRY_PLAN), [], "the plan the Bicep mirrors passes");
    const roles = byType("Microsoft.Authorization/roleAssignments").map((r) => ({ scope: line(r.body, "scope"), body: r.body }));
    assert.equal(roles.length, 2);
    assert.equal(roles[0].scope, "search");
    assert.match(roles[0].body, /principalId: project\.identity\.principalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId\('Microsoft\.Authorization\/roleDefinitions', roles\.searchIndexDataReader\)/);
    assert.equal(roles[1].scope, "account");
    assert.match(roles[1].body, /principalId: builderPrincipalId, principalType: 'User', roleDefinitionId: subscriptionResourceId\('Microsoft\.Authorization\/roleDefinitions', roles\.foundryUser\)/);
    assert.match(bicep, /searchIndexDataReader: '1407120a-92aa-4202-b7e9-c0e197c71c8f'/);
    assert.match(bicep, /foundryUser: '53ca6127-db72-4b80-b1b0-d745d6d5456d'/);
  });
});
