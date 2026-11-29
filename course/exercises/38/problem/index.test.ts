import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { SEARCH_API, azureHttp, live } from "./azure.ts";
import { COURSE_PLAN, GRANTS, ROLE_IDS, minimalRoles, requestAuthProblems, validateAccessPlan, type AccessPlan, type Principal } from "./index.ts";

const rules = (plan: AccessPlan) => validateAccessPlan(plan).map((f) => `${f.severity}:${f.rule}`);
const keyless = { disableLocalAuth: true, publicNetworkAccess: "Disabled" as const, identity: "SystemAssigned" as const };
const planFor = (...principals: Principal[]): AccessPlan => ({ service: keyless, principals });
const api = (roles: Principal["roles"], needs: Principal["needs"] = ["query"]): Principal => ({ name: "faq-api", kind: "managedIdentity", needs, roles });

describe("what each role can do", () => {
  test("the data-plane roles split reading from writing, and neither manages objects or reads keys", () => {
    assert.deepEqual(GRANTS["Search Index Data Reader"], ["query"]);
    assert.ok(GRANTS["Search Index Data Contributor"].includes("load"));
    assert.ok(!GRANTS["Search Index Data Contributor"].includes("manage-objects"));
    assert.ok(!GRANTS["Search Index Data Contributor"].includes("read-keys"));
  });

  test("Search Service Contributor manages objects but cannot query or load through roles, and it can read admin keys", () => {
    assert.ok(GRANTS["Search Service Contributor"].includes("manage-objects"));
    assert.ok(!GRANTS["Search Service Contributor"].includes("query"));
    assert.ok(GRANTS["Search Service Contributor"].includes("read-keys"));
    assert.ok(!GRANTS.Owner.includes("query"), "Owner cannot query an index through roles either");
  });

  test("the built-in role ids are the documented ones", () => {
    assert.equal(ROLE_IDS["Search Index Data Reader"], "1407120a-92aa-4202-b7e9-c0e197c71c8f");
  });
});

describe("minimal roles", () => {
  test("query only is Search Index Data Reader; loading or elevated read needs Data Contributor", () => {
    assert.deepEqual(minimalRoles(["query"]), ["Search Index Data Reader"]);
    assert.deepEqual(minimalRoles(["query", "load"]), ["Search Index Data Contributor"]);
    assert.deepEqual(minimalRoles(["elevated-read"]), ["Search Index Data Contributor"]);
  });

  test("object management adds Search Service Contributor; viewing definitions alone is Reader", () => {
    assert.deepEqual(minimalRoles(["load", "manage-objects"]), ["Search Index Data Contributor", "Search Service Contributor"]);
    assert.deepEqual(minimalRoles(["view-definitions"]), ["Reader"]);
    assert.deepEqual(minimalRoles(["manage-objects", "view-definitions"]), ["Search Service Contributor"]);
    assert.deepEqual(minimalRoles([]), []);
    assert.throws(() => minimalRoles(["delete-everything" as "query"]), /unknown need/);
  });
});

describe("the access-plan validator", () => {
  test("a keyless, private, least-privilege plan has no findings", () => {
    assert.deepEqual(validateAccessPlan(planFor(api([{ role: "Search Index Data Reader", scope: "service" }]))), []);
  });

  test("keys left on, or authOptions next to disableLocalAuth, are errors", () => {
    assert.deepEqual(rules({ service: { ...keyless, disableLocalAuth: false }, principals: [] }), ["error:keys-enabled"]);
    assert.deepEqual(rules({ service: { ...keyless, disableLocalAuth: undefined }, principals: [] }), ["error:keys-enabled"]);
    assert.deepEqual(rules({ service: { ...keyless, authOptions: { aadOrApiKey: {} } }, principals: [] }), ["error:auth-options-conflict"]);
  });

  test("an app that only queries but holds Contributor can read admin keys: an error with the reason", () => {
    const findings = validateAccessPlan(planFor(api([{ role: "Search Index Data Reader", scope: "service" }, { role: "Contributor", scope: "service" }])));
    assert.deepEqual(findings.map((f) => f.rule), ["excess-role"]);
    assert.equal(findings[0].severity, "error");
    assert.match(findings[0].message, /admin keys/);
  });

  test("Data Contributor for a query-only app is a warning; Search Service Contributor alone is missing the query role", () => {
    assert.deepEqual(rules(planFor(api([{ role: "Search Index Data Contributor", scope: "service" }]))), ["warning:excess-role"]);
    assert.deepEqual(rules(planFor(api([{ role: "Search Service Contributor", scope: "service" }]))), ["error:missing-role", "error:excess-role"]);
    assert.match(validateAccessPlan(planFor(api([])))[0].message, /assign Search Index Data Reader/);
  });

  test("broad scopes, API keys in code and duplicate principals are flagged", () => {
    assert.deepEqual(rules(planFor(api([{ role: "Search Index Data Reader", scope: "subscription" }]))), ["warning:broad-scope"]);
    assert.deepEqual(rules(planFor({ ...api([{ role: "Search Index Data Reader", scope: "service" }]), usesApiKey: true })), ["error:api-key-used"]);
    const p = api([{ role: "Search Index Data Reader", scope: "index" }]);
    assert.deepEqual(rules(planFor(p, p)), ["error:duplicate-principal"]);
  });

  test("outbound calls without a managed identity are an error; a public endpoint is information", () => {
    assert.deepEqual(rules({ service: { ...keyless, identity: "None", outboundCalls: true }, principals: [] }), ["error:no-managed-identity"]);
    assert.deepEqual(rules({ service: { ...keyless, publicNetworkAccess: "Enabled" }, principals: [] }), ["info:public-network"]);
  });

  test("the course's own Bicep plan passes, with the public endpoint noted", () => {
    assert.deepEqual(rules(COURSE_PLAN), ["info:public-network"]);
  });
});

describe("request headers", () => {
  test("a Bearer token alone is right; a key alongside it wins and is flagged", () => {
    assert.deepEqual(requestAuthProblems({ Authorization: "Bearer eyJ" }), []);
    assert.deepEqual(requestAuthProblems({ authorization: "Bearer eyJ", "api-key": "k" }), [
      "api-key header present: keys must not be used",
      "with both, the service authenticates with the key and ignores the token",
    ]);
    assert.deepEqual(requestAuthProblems({}), ["no Bearer token in Authorization"]);
  });
});

describe.runIf(live)("live: the service refuses keys and anonymous calls", () => {
  test("the service resource has disableLocalAuth set to true", { timeout: 60_000 }, () => {
    const name = new URL(live!.searchEndpoint).hostname.split(".")[0];
    const az = (args: string[]) => execFileSync("az", args, { encoding: "utf8", shell: process.platform === "win32" }).trim();
    const id = az(["resource", "list", "--resource-type", "Microsoft.Search/searchServices", "--name", name, "--query", "[0].id", "-o", "tsv"]);
    assert.ok(id, `no search service named ${name} in the signed-in subscription`);
    assert.equal(JSON.parse(az(["resource", "show", "--ids", id, "--query", "properties.disableLocalAuth", "-o", "json"])), true);
  });

  test("an Entra token works; an API key and no credentials are rejected", { timeout: 60_000 }, async () => {
    const url = `${live!.searchEndpoint}/servicestats?api-version=${SEARCH_API}`;
    assert.equal((await azureHttp({ method: "GET", url, audience: "search" })).status, 200);
    const withKey = await fetch(url, { headers: { "api-key": "not-a-real-key" } });
    assert.ok([401, 403].includes(withKey.status), `a key got ${withKey.status}`);
    const anonymous = await fetch(url);
    assert.ok([401, 403].includes(anonymous.status), `no credentials got ${anonymous.status}`);
  });
});
