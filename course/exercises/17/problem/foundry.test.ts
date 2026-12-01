import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FOUNDRY, FOUNDRY_IDENTITY_TYPES, FOUNDRY_ROLES, NORTHBANK_FOUNDRY_PLAN, foundryPlanProblems, type FoundryPlan } from "./index.ts";

const plan = (change: (p: FoundryPlan) => void): FoundryPlan => {
  const p = structuredClone(NORTHBANK_FOUNDRY_PLAN);
  change(p);
  return p;
};
const loose = (change: (p: Record<string, any>) => void): FoundryPlan => plan((p) => change(p as unknown as Record<string, any>));
const rules = (p: FoundryPlan) => foundryPlanProblems(p).map((f) => f.rule);
const reason = (p: FoundryPlan, rule: string) => foundryPlanProblems(p).find((f) => f.rule === rule)?.message ?? "";
const kb = (p: FoundryPlan) => p.connections[0];

describe("the Foundry project plan validator", () => {
  test("the Northbank Foundry plan has no findings, and every finding is an error with a reason", () => {
    assert.deepEqual(foundryPlanProblems(NORTHBANK_FOUNDRY_PLAN), []);
    const broken = plan((p) => {
      p.account.disableLocalAuth = false;
      p.connections = [];
      p.roleAssignments = [];
    });
    assert.deepEqual(rules(broken), ["keys-enabled", "no-kb-connection", "missing-role", "missing-role"]);
    for (const f of foundryPlanProblems(broken)) assert.ok(f.severity === "error" && f.message.length > 30, f.rule);
  });

  test("the Foundry resource is an AIServices S0 account with project management, a managed identity, a custom subdomain and keys off", () => {
    assert.deepEqual(rules(plan((p) => (p.account.kind = "OpenAI"))), ["wrong-kind"]);
    assert.deepEqual(rules(plan((p) => (p.account.kind = "aiservices"))), ["wrong-kind"], "the kind is matched exactly");
    assert.deepEqual(rules(plan((p) => (p.account.sku = "F0"))), ["wrong-sku"]);
    assert.match(reason(plan((p) => delete p.account.allowProjectManagement), "no-project-management"), /can't be changed after the resource is created/);
    assert.deepEqual(rules(loose((p) => (p.account.allowProjectManagement = "true"))), ["no-project-management"], "the string \"true\" isn't true");
    assert.match(reason(plan((p) => delete p.account.identity), "no-account-identity"), /project creation fails without one/);
    assert.deepEqual(rules(plan((p) => (p.account.identity = "None"))), ["no-account-identity"]);
    for (const identity of FOUNDRY_IDENTITY_TYPES.filter((t) => t !== "None")) assert.deepEqual(rules(plan((p) => (p.account.identity = identity))), [], identity);
    for (const bad of ["systemassigned", "SystemAssigned,UserAssigned", 1])
      assert.deepEqual(rules(loose((p) => (p.account.identity = bad))), ["invalid-plan", "no-account-identity"], String(bad));
    for (const sub of [undefined, "", "a", "Northbank", "-northbank", "northbank-", "north_bank", "x".repeat(65)])
      assert.deepEqual(rules(plan((p) => (p.account.customSubDomainName = sub))), ["no-custom-subdomain"], String(sub));
    assert.deepEqual(rules(plan((p) => (p.account.customSubDomainName = "ab"))), []);
    assert.deepEqual(rules(plan((p) => (p.account.customSubDomainName = "a".repeat(64)))), []);
    assert.match(reason(plan((p) => delete p.account.disableLocalAuth), "keys-enabled"), /API keys are refused/);
  });

  test("the project has a valid name and a system-assigned identity", () => {
    assert.match(reason(plan((p) => (p.project.identity = "UserAssigned")), "no-project-identity"), /connection authenticates as it/);
    assert.deepEqual(rules(plan((p) => delete p.project.identity)), ["no-project-identity"]);
    assert.deepEqual(rules(plan((p) => (p.project.identity = "SystemAssigned, UserAssigned"))), []);
    for (const name of ["", "n", ".northbank", "north bank", "x".repeat(65)]) assert.deepEqual(rules(plan((p) => (p.project.name = name))), ["invalid-name"], name);
    assert.deepEqual(rules(plan((p) => (p.project.name = "North_bank.v2-test"))), []);
  });

  test("exactly one RemoteTool connection authenticates as the project identity, with no stored credentials", () => {
    assert.deepEqual(rules(plan((p) => (kb(p).authType = "ApiKey"))), ["wrong-auth-type"]);
    assert.deepEqual(rules(plan((p) => (kb(p).authType = "projectmanagedidentity"))), ["wrong-auth-type"]);
    assert.match(reason(plan((p) => (kb(p).credentials = { key: "secret" })), "stored-credential"), /stores none/);
    assert.deepEqual(rules(plan((p) => (kb(p).credentials = undefined))), ["stored-credential"], "even an empty credentials field is refused");
    assert.deepEqual(rules(plan((p) => (kb(p).audience = "https://search.azure.com"))), ["wrong-audience"], "the trailing slash is part of the audience");
    assert.deepEqual(rules(plan((p) => delete kb(p).audience)), ["wrong-audience"]);
    assert.match(reason(plan((p) => (kb(p).category = "ApiKey")), "unexpected-connection"), /holds only the RemoteTool connection/);
    assert.deepEqual(rules(plan((p) => (kb(p).category = "ApiKey"))), ["unexpected-connection", "no-kb-connection"]);
    assert.deepEqual(rules(plan((p) => p.connections.push({ ...kb(p), name: "second-kb" }))), ["duplicate-connection"]);
    assert.deepEqual(rules(plan((p) => p.connections.push({ ...kb(p) }))), ["duplicate-connection", "duplicate-connection"], "a repeated name, and a second RemoteTool connection");
    assert.deepEqual(rules(loose((p) => (p.connections[0].isSharedToAll = "yes"))), ["invalid-plan"]);
    assert.deepEqual(rules(plan((p) => delete kb(p).isSharedToAll)), []);
    for (const name of ["kb", "-kb-mcp", "kb mcp", "k".repeat(34)]) assert.deepEqual(rules(plan((p) => (kb(p).name = name))), ["invalid-name"], name);
  });

  test("the connection targets exactly a knowledge base MCP endpoint with the documented api-version", () => {
    const good = `https://srch-saiel.search.windows.net/knowledgebases/northbank-kb/mcp?api-version=${FOUNDRY.knowledgeBaseMcpApiVersion}`;
    assert.equal(kb(NORTHBANK_FOUNDRY_PLAN).target, good);
    const wrong = [
      good.replace("https:", "http:"),
      good.replace("2026-11-01-preview", "2025-05-01-preview"),
      good.replace("?api-version", "?x=1&api-version"),
      `${good}&api-version=2025-05-01-preview`,
      `${good}#frag`,
      good.replace("srch-saiel", "user:pass@srch-saiel"),
      good.replace(".net/", ".net:8443/"),
      good.replace("srch-saiel", "SRCH-SAIEL"),
      good.replace("srch-saiel.search.windows.net", "srch-saiel.search.windows.net.evil.example"),
      good.replace("srch-saiel.search.windows.net", "evil.example/srch-saiel.search.windows.net"),
      good.replace("srch-saiel.search.windows.net", "a.b.search.windows.net"),
      good.replace("/mcp", "/mcp/"),
      good.replace("/knowledgebases/", "/indexes/"),
      good.replace("northbank-kb", "northbank%2Fkb"),
      good.replace("northbank-kb", "../northbank-kb"),
      ` ${good}`,
      "not a url",
    ];
    for (const target of wrong) assert.deepEqual(rules(plan((p) => (kb(p).target = target))), ["wrong-target"], target);
    assert.deepEqual(rules(loose((p) => (p.connections[0].target = 42))), ["wrong-target"]);
  });

  test("roles are exactly the two the plan needs: missing, extra and broader roles are refused", () => {
    assert.match(reason(plan((p) => (p.roleAssignments = p.roleAssignments.filter((r) => r.principal !== "project"))), "missing-role"), /Search Index Data Reader on the search service/);
    assert.match(reason(plan((p) => (p.roleAssignments = p.roleAssignments.filter((r) => r.principal !== "builder"))), "missing-role"), /Foundry User on the Foundry resource/);
    assert.deepEqual(rules(plan((p) => (p.roleAssignments[0].role = "Search Index Data Contributor"))), ["excess-role", "missing-role"], "the project only reads");
    assert.deepEqual(rules(plan((p) => p.roleAssignments.push({ principal: "builder", role: "Foundry Owner", on: "account" }))), ["excess-role"]);
    assert.deepEqual(rules(plan((p) => p.roleAssignments.push({ principal: "project", role: "Owner", on: "account" }))), ["excess-role"]);
    assert.deepEqual(rules(plan((p) => (p.roleAssignments[1].on = "resourceGroup"))), ["excess-role", "missing-role"], "the scope is part of the role");
    assert.deepEqual(rules(plan((p) => p.roleAssignments.push({ ...p.roleAssignments[0] }))), ["duplicate-role"]);
    assert.deepEqual(rules(loose((p) => (p.roleAssignments[0].role = 7))), ["invalid-plan", "missing-role"]);
    assert.equal(FOUNDRY_ROLES.length, 2);
  });

  test("unknown fields are findings, so a misspelt or extra setting is never ignored", () => {
    assert.deepEqual(rules(loose((p) => (p.account.disableLocalAuthentication = true))), ["unknown-field"]);
    assert.deepEqual(rules(loose((p) => (p.account.publicNetworkAccess = "Enabled"))), ["unknown-field"]);
    assert.deepEqual(rules(loose((p) => (p.project.tags = {}))), ["unknown-field"]);
    assert.deepEqual(rules(loose((p) => (p.connections[0].apiKey = "secret"))), ["unknown-field"]);
    assert.deepEqual(rules(loose((p) => (p.roleAssignments[0].condition = "x"))), ["unknown-field"]);
    assert.deepEqual(rules(loose((p) => (p.agents = []))), ["unknown-field"], "agents are created through the project endpoint, not in this plan");
  });

  test("wrong shapes, inherited properties and Object.create copies give findings instead of passing", () => {
    for (const bad of [null, undefined, 5, "plan", []]) assert.deepEqual(rules(bad as unknown as FoundryPlan).slice(0, 1), ["invalid-plan"], String(bad));
    assert.ok(rules(loose((p) => (p.account = null))).includes("invalid-plan"));
    assert.ok(rules(loose((p) => (p.connections = { 0: p.connections[0] }))).includes("invalid-plan"), "an object isn't a list");
    assert.ok(rules(loose((p) => (p.connections = [null, 3, p.connections[0]]))).filter((r) => r === "invalid-plan").length === 2);
    assert.ok(rules(loose((p) => delete p.roleAssignments)).includes("invalid-plan"), "a missing role list is a finding");
    const inherited = loose((p) => (p.account = Object.create(NORTHBANK_FOUNDRY_PLAN.account)));
    assert.deepEqual(rules(inherited), ["wrong-kind", "wrong-sku", "no-project-management", "no-account-identity", "no-custom-subdomain", "keys-enabled"], "inherited settings don't count");
    const copy = Object.create(NORTHBANK_FOUNDRY_PLAN) as FoundryPlan;
    assert.ok(rules(copy).includes("no-kb-connection") && rules(copy).includes("invalid-plan"), "a plan made with Object.create reads nothing of its own");
    const sneaky = { toString: () => { throw new Error("called toString"); } };
    assert.deepEqual(rules(loose((p) => (p.account.kind = sneaky))), ["wrong-kind"], "values are checked with typeof, never converted");
  });

  test("input that can't be read gives one invalid-plan finding, and no input ever throws", () => {
    const getter = plan(() => undefined);
    Object.defineProperty(getter.account, "kind", { get: () => { throw new Error("boom"); }, enumerable: true });
    assert.deepEqual(foundryPlanProblems(getter), [{ rule: "invalid-plan", severity: "error", message: "plan could not be read: boom" }]);
    const trap = new Proxy(structuredClone(NORTHBANK_FOUNDRY_PLAN), { ownKeys: () => { throw new Error("trap"); } });
    assert.deepEqual(foundryPlanProblems(trap), [{ rule: "invalid-plan", severity: "error", message: "plan could not be read: trap" }]);
    const symbol = new Proxy(structuredClone(NORTHBANK_FOUNDRY_PLAN), { getOwnPropertyDescriptor: () => { throw Symbol("s"); } });
    assert.deepEqual(foundryPlanProblems(symbol), [{ rule: "invalid-plan", severity: "error", message: "plan could not be read: an unreadable value" }]);
    const hostileError = new Proxy(structuredClone(NORTHBANK_FOUNDRY_PLAN), {
      getOwnPropertyDescriptor: () => {
        throw Object.defineProperty(new Error("x"), "message", { get: () => { throw new Error("again"); } });
      },
    });
    assert.deepEqual(foundryPlanProblems(hostileError), [{ rule: "invalid-plan", severity: "error", message: "plan could not be read: an unreadable value" }]);
    assert.deepEqual(foundryPlanProblems(new Proxy(structuredClone(NORTHBANK_FOUNDRY_PLAN), {})), [], "a transparent Proxy reads normally");

    // Seeded property test: replace one value anywhere in the plan with a hostile one. It never throws, and it never passes.
    let seed = 20261201;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const hostile: unknown[] = [null, undefined, 0, -1, NaN, "", " ", "x", true, false, [], {}, 10n, Symbol("v"), () => 1, new Proxy({}, { ownKeys: () => { throw new Error("p"); } }), Object.create(null)];
    const paths = (o: unknown, at: (string | number)[] = []): (string | number)[][] =>
      o !== null && typeof o === "object" ? Object.keys(o).flatMap((k) => [[...at, k], ...paths((o as Record<string, unknown>)[k], [...at, k])]) : [];
    const all = paths(NORTHBANK_FOUNDRY_PLAN);
    for (let i = 0; i < 2000; i++) {
      const p = structuredClone(NORTHBANK_FOUNDRY_PLAN) as unknown as Record<string, any>;
      const path = all[Math.floor(rnd() * all.length)];
      let parent = p;
      for (const k of path.slice(0, -1)) parent = parent[k];
      const pick = Math.floor(rnd() * hostile.length);
      const value = hostile[pick];
      const last = path[path.length - 1];
      const removed = rnd() < 0.1;
      if (removed) delete parent[last];
      else parent[last] = value;
      // The only harmless changes: the same value again, or isSharedToAll (optional) left out, undefined, true or false.
      const original = path.reduce<any>((o, k) => o[k], NORTHBANK_FOUNDRY_PLAN);
      const harmless = (!removed && value === original) || (last === "isSharedToAll" && (removed || value === undefined || typeof value === "boolean"));
      let findings: unknown[] = [];
      assert.doesNotThrow(() => (findings = foundryPlanProblems(p as unknown as FoundryPlan)), path.join("."));
      if (!harmless) assert.ok(findings.length > 0, `${path.join(".")} ${removed ? "removed" : `= hostile value ${pick}`} must not pass`);
    }
  });

  test("the Bicep file declares what the plan says", () => {
    assert.deepEqual(foundryPlanProblems(NORTHBANK_FOUNDRY_PLAN), [], "the plan the Bicep mirrors passes");
    const bicep = readFileSync(new URL("./foundry-project.bicep", import.meta.url), "utf8");
    for (const text of [
      "'Microsoft.CognitiveServices/accounts@2025-06-01'",
      "kind: 'AIServices'",
      "sku: { name: 'S0' }",
      "allowProjectManagement: true",
      "customSubDomainName: accountName",
      "disableLocalAuth: true",
      "'Microsoft.CognitiveServices/accounts/projects@2025-06-01'",
      "identity: { type: 'SystemAssigned' }",
      "'Microsoft.CognitiveServices/accounts/projects/connections@2025-10-01-preview'",
      "category: 'RemoteTool'",
      "authType: 'ProjectManagedIdentity'",
      "/mcp?api-version=2026-11-01-preview'",
      "audience: 'https://search.azure.com/'",
      "1407120a-92aa-4202-b7e9-c0e197c71c8f",
      "53ca6127-db72-4b80-b1b0-d745d6d5456d",
    ])
      assert.ok(bicep.includes(text), `foundry-project.bicep declares ${text}`);
    assert.equal(bicep.match(/'Microsoft\.Authorization\/roleAssignments@/g)?.length, 2, "exactly two role assignments");
    assert.doesNotMatch(bicep, /listKeys\(|apiKey|AccountKey=|^\s*credentials\s*:/m);
  });
});
