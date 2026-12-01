import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NORTHBANK_PRIVATE_PLAN, OUTBOUND_LINKS, SEARCH_PRIVATE_DNS_ZONE, privatePlanProblems, type PrivatePlan } from "./index.ts";

const plan = (change: (p: PrivatePlan) => void): PrivatePlan => {
  const p = structuredClone(NORTHBANK_PRIVATE_PLAN);
  change(p);
  return p;
};
const rules = (p: PrivatePlan) => privatePlanProblems(p).map((f) => f.rule);
const reason = (p: PrivatePlan, rule: string) => privatePlanProblems(p).find((f) => f.rule === rule)?.message ?? "";

describe("the private-endpoint plan validator", () => {
  test("the Northbank private plan has no findings, and every finding is an error with a reason", () => {
    assert.deepEqual(privatePlanProblems(NORTHBANK_PRIVATE_PLAN), []);
    const broken = plan((p) => {
      p.service.publicNetworkAccess = "Enabled";
      p.privateEndpoints = [];
    });
    for (const f of privatePlanProblems(broken)) assert.ok(f.severity === "error" && f.message.length > 20, f.rule);
  });

  test("public network access must be Disabled, keys disabled, and the tier Basic or higher", () => {
    assert.deepEqual(rules(plan((p) => (p.service.publicNetworkAccess = "Enabled"))), ["public-network"]);
    assert.deepEqual(rules(plan((p) => delete p.service.publicNetworkAccess)), ["public-network"]);
    assert.deepEqual(rules(plan((p) => (p.service.publicNetworkAccess = "Disabled"))), [], "the value is case-insensitive");
    assert.match(reason(plan((p) => (p.service.disableLocalAuth = false)), "keys-enabled"), /not who sends them/);
    assert.deepEqual(rules(plan((p) => (p.service.sku = "free"))), ["tier-too-low"]);
  });

  test("the inbound private endpoint uses groupId searchService, with privatelink.search.windows.net linked and attached", () => {
    assert.deepEqual(rules(plan((p) => (p.privateEndpoints = []))), ["no-private-endpoint"]);
    assert.deepEqual(rules(plan((p) => (p.privateEndpoints[0].groupIds = ["blob"]))), ["wrong-group-id", "no-private-endpoint"]);
    assert.deepEqual(rules(plan((p) => (p.privateDnsZones = []))), ["dns-zone-missing"]);
    assert.match(reason(plan((p) => (p.privateDnsZones[0].linkedVnets = ["vnet-other"])), "dns-zone-not-linked"), /link privatelink\.search\.windows\.net to vnet-saiel/);
    assert.deepEqual(rules(plan((p) => delete p.privateEndpoints[0].dnsZone)), ["dns-zone-not-attached"]);
    assert.equal(SEARCH_PRIVATE_DNS_ZONE, "privatelink.search.windows.net");
  });

  test("outbound calls need shared private links with the documented group ids, approved on the target resource", () => {
    assert.deepEqual([OUTBOUND_LINKS.storageBlob.groupId, OUTBOUND_LINKS.azureOpenAI.groupId], ["blob", "openai_account"]);
    assert.match(reason(plan((p) => (p.sharedPrivateLinks = p.sharedPrivateLinks.filter((l) => l.groupId !== "blob"))), "no-shared-private-link"), /groupId "blob".*inbound traffic only/);
    const pending = plan((p) => (p.sharedPrivateLinks[1].status = "Pending"));
    assert.deepEqual(rules(pending), ["shared-private-link-not-approved"]);
    assert.match(reason(pending, "shared-private-link-not-approved"), /spl-openai is Pending: the owner of the target openai resource must approve/);
    assert.deepEqual(rules(plan((p) => (p.sharedPrivateLinks[0].groupId = "file"))), ["no-shared-private-link", "unknown-shared-private-link"]);
    assert.deepEqual(rules(plan((p) => (p.outbound = {}))), ["unknown-shared-private-link", "unknown-shared-private-link"], "links no call needs are flagged");
  });

  test("keyless roles are still required on the private network", () => {
    assert.match(reason(plan((p) => (p.roleAssignments = p.roleAssignments.filter((r) => r.principal !== "faq-api"))), "missing-role"), /faq-api needs Search Index Data Reader.*still needs a role/);
    assert.deepEqual(rules(plan((p) => (p.roleAssignments = p.roleAssignments.filter((r) => r.role !== "Storage Blob Data Reader")))), ["missing-role"]);
    assert.deepEqual(rules(plan((p) => (p.roleAssignments[0].role = "Search Index Data Contributor"))), ["missing-role"], "the app's role is checked by name, not just present");
    assert.deepEqual(rules(plan((p) => (p.service.identity = "None"))), ["no-managed-identity", "no-managed-identity"]);
  });

  test("the Bicep snippet declares what the plan says", () => {
    assert.deepEqual(privatePlanProblems(NORTHBANK_PRIVATE_PLAN), [], "the plan the snippet mirrors passes");
    const bicep = readFileSync(new URL("./private-endpoint.bicep", import.meta.url), "utf8");
    for (const text of ["publicNetworkAccess: 'disabled'", "disableLocalAuth: true", "groupIds: ['searchService']", `name: '${SEARCH_PRIVATE_DNS_ZONE}'`, "virtualNetworkLinks", "privateDnsZoneGroups", "groupId: 'blob'", "groupId: 'openai_account'", "1407120a-92aa-4202-b7e9-c0e197c71c8f"])
      assert.ok(bicep.includes(text), `private-endpoint.bicep declares ${text}`);
    assert.doesNotMatch(bicep, /listKeys\(|apiKey|AccountKey=/);
  });
});
