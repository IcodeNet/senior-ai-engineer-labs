import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IDENTITY_TYPES, NORTHBANK_PRIVATE_PLAN, OUTBOUND_LINKS, PRIVATE_TIERS, SEARCH_PRIVATE_DNS_ZONE, privatePlanProblems, type PrivatePlan } from "./index.ts";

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

  test("only documented dedicated tiers pass: Free, Serverless, S3 HD with outbound links and unknown names are refused", () => {
    assert.deepEqual(rules(plan((p) => (p.service.sku = "Free "))), ["tier-too-low"]);
    assert.match(reason(plan((p) => (p.service.sku = "serverless")), "tier-too-low"), /Serverless tier doesn't support outbound shared private links/);
    assert.match(reason(plan((p) => (p.service.sku = "bogus")), "unknown-tier"), /"bogus" is not a tier name; use one of basic, standard/);
    const s3hd = plan((p) => Object.assign(p.service, { sku: "standard3", hostingMode: "highDensity" }));
    assert.match(reason(s3hd, "tier-too-low"), /S3 HD .* doesn't support outbound shared private links/);
    const s3hdInboundOnly = plan((p) => {
      Object.assign(p.service, { sku: "standard3", hostingMode: "highDensity" });
      p.outbound = {};
      p.sharedPrivateLinks = [];
      p.roleAssignments = p.roleAssignments.filter((r) => r.principal !== "search");
    });
    assert.deepEqual(rules(s3hdInboundOnly), [], "S3 HD still supports an inbound private endpoint");
    for (const sku of PRIVATE_TIERS) assert.deepEqual(rules(plan((p) => (p.service.sku = sku.toUpperCase()))), [], sku);
    assert.deepEqual(rules(plan((p) => (p.service.sku = " Standard2 "))), []);
  });

  test("two shared private links for the same resource and group id are refused, whichever comes first", () => {
    for (const status of ["Pending", "Approved"] as const) {
      const dup = plan((p) => p.sharedPrivateLinks.unshift({ name: "spl-blob-2", resourceType: "Microsoft.Storage/storageAccounts", groupId: "blob", status }));
      assert.match(reason(dup, "duplicate-shared-private-link"), /spl-blob-2 and spl-blob both link to Microsoft\.Storage\/storageAccounts with groupId "blob": .*only one shared private link per resource and subresource/);
    }
    const twoAccounts = plan((p) => {
      p.sharedPrivateLinks[0].resourceId = "/subscriptions/x/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/a";
      p.sharedPrivateLinks.push({ name: "spl-blob-b", resourceType: "Microsoft.Storage/storageAccounts", resourceId: "/subscriptions/x/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/b", groupId: "blob", status: "Approved" });
    });
    assert.ok(!rules(twoAccounts).includes("duplicate-shared-private-link"), "different storage accounts are different resources");
  });

  test("wrong types and inherited properties give findings instead of throwing", () => {
    const odd = plan((p) => Object.assign(p.service, { sku: 42, publicNetworkAccess: false }));
    assert.deepEqual(rules(odd), ["unknown-tier", "public-network"]);
    const inherited = plan((p) => {
      p.service = Object.create({ publicNetworkAccess: "Disabled", disableLocalAuth: true, sku: "basic", identity: "SystemAssigned" });
      p.outbound = Object.create({ storageBlob: true });
    });
    assert.deepEqual(rules(inherited).slice(0, 3), ["unknown-tier", "public-network", "keys-enabled"], "inherited service settings don't count");
    assert.ok(rules(inherited).includes("unknown-shared-private-link"), "an inherited outbound need doesn't count either");
  });

  test("a malformed plan gives findings and never throws, and an Object.create copy of a good plan doesn't pass", () => {
    const bad = (change: (p: Record<string, unknown>) => void) => {
      const p = structuredClone(NORTHBANK_PRIVATE_PLAN) as unknown as Record<string, unknown>;
      change(p);
      return rules(p as unknown as PrivatePlan);
    };
    const links = (p: Record<string, unknown>) => p.sharedPrivateLinks as Record<string, unknown>[];
    assert.ok(bad((p) => (p.sharedPrivateLinks = [{ name: "spl-x", groupId: "blob", status: "Approved" }])).includes("invalid-plan"), "neither resourceId nor resourceType");
    assert.ok(bad((p) => (links(p)[0].resourceType = 5)).includes("invalid-plan"), "resourceType: 5");
    assert.ok(bad((p) => (links(p)[0].resourceId = 7)).includes("invalid-plan"), "resourceId: 7");
    assert.ok(bad((p) => (p.sharedPrivateLinks = null)).includes("invalid-plan"), "sharedPrivateLinks: null");
    assert.ok(bad((p) => (p.privateEndpoints = [null, 3])).includes("invalid-plan"), "elements that aren't objects");
    assert.ok(bad((p) => ((p.privateEndpoints as Record<string, unknown>[])[0].groupIds = "searchService")).includes("invalid-plan"), "groupIds not a list");
    assert.ok(bad((p) => delete p.roleAssignments).includes("missing-role"), "missing roleAssignments means none");
    assert.ok(bad((p) => (p.service = null)).includes("invalid-plan"));
    assert.ok(bad((p) => delete p.appPrincipal).includes("invalid-plan"));
    const sneakyMode = { toString: () => { throw new Error("called toString"); } };
    assert.ok(bad((p) => Object.assign(p.service as object, { hostingMode: sneakyMode })).includes("invalid-plan"), "hostingMode is checked with typeof");
    const copy = Object.create(NORTHBANK_PRIVATE_PLAN) as PrivatePlan;
    assert.ok(rules(copy).length > 0, "a plan made with Object.create reads nothing of its own");
    assert.ok(rules(copy).includes("no-private-endpoint"));
  });

  test("Serverless passes inbound-only, highDensity needs standard3, and resource ids are compared normalised", () => {
    const inboundOnly = (p: PrivatePlan) => {
      p.outbound = {};
      p.sharedPrivateLinks = [];
      p.roleAssignments = p.roleAssignments.filter((r) => r.principal !== "search");
    };
    assert.deepEqual(rules(plan((p) => (inboundOnly(p), (p.service.sku = "serverless")))), [], "Serverless supports an inbound private endpoint");
    assert.deepEqual(rules(plan((p) => (p.service.sku = "serverless"))), ["tier-too-low"], "but not outbound shared private links");
    assert.match(reason(plan((p) => (p.service.hostingMode = "highDensity")), "invalid-hosting-mode"), /highDensity applies only to standard3; basic uses default/);
    assert.deepEqual(rules(plan((p) => (p.service.hostingMode = "default"))), []);
    const dup = plan((p) => {
      p.sharedPrivateLinks[0].resourceId = "/subscriptions/x/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/northbank";
      p.sharedPrivateLinks.push({ name: "spl-blob-2", resourceType: "Microsoft.Storage/storageAccounts", resourceId: "/SUBSCRIPTIONS/x/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/Northbank/", groupId: "blob", status: "Approved" });
    });
    assert.ok(rules(dup).includes("duplicate-shared-private-link"), "case and a trailing slash don't make a different resource");
  });

  test("a malformed outbound is never read as no outbound calls, and identity must be a documented type", () => {
    const noLinks = (p: PrivatePlan) => {
      p.sharedPrivateLinks = [];
      p.roleAssignments = p.roleAssignments.filter((r) => r.principal !== "search");
    };
    const yes = rules(plan((p) => (noLinks(p), ((p as unknown as Record<string, unknown>).outbound = "yes"))));
    assert.ok(yes.includes("invalid-plan") && yes.includes("no-shared-private-link"), "outbound: \"yes\"");
    const flags = rules(plan((p) => (noLinks(p), ((p as unknown as Record<string, unknown>).outbound = { storageBlob: "true", azureOpenAI: 1 }))));
    assert.equal(flags.filter((r) => r === "invalid-plan").length, 2, "both flags are flagged");
    assert.equal(flags.filter((r) => r === "no-shared-private-link").length, 2, "and both calls are still checked");
    assert.ok(rules(plan((p) => ((p as unknown as Record<string, unknown>).outbound = []))).includes("invalid-plan"), "an array isn't an outbound object");
    for (const identity of [5, "Bogus", "none", "systemassigned"]) {
      const r = rules(plan((p) => ((p.service as Record<string, unknown>).identity = identity)));
      assert.ok(r.includes("invalid-plan") && r.includes("no-managed-identity"), `identity ${String(identity)}`);
    }
    for (const identity of IDENTITY_TYPES.filter((t) => t !== "None")) assert.deepEqual(rules(plan((p) => (p.service.identity = identity))), [], identity);
  });

  test("input that can't be read at all gives one invalid-plan finding instead of throwing", () => {
    const getter = plan(() => undefined);
    Object.defineProperty(getter.service, "sku", { get: () => { throw new Error("boom"); }, enumerable: true });
    assert.deepEqual(privatePlanProblems(getter), [{ rule: "invalid-plan", severity: "error", message: "plan could not be read: boom" }]);
    const trap = new Proxy(structuredClone(NORTHBANK_PRIVATE_PLAN), { getOwnPropertyDescriptor: () => { throw new Error("trap"); } });
    assert.deepEqual(privatePlanProblems(trap), [{ rule: "invalid-plan", severity: "error", message: "plan could not be read: trap" }]);
    assert.deepEqual(privatePlanProblems(new Proxy(structuredClone(NORTHBANK_PRIVATE_PLAN), {})), [], "a transparent Proxy reads normally");
  });
});
