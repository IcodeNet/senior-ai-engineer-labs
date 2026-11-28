// Static contract tests for azure/main.bicep, run offline in `npm run test:tools`. CI also compiles the template with
// `az bicep build`; these tests pin the properties the course relies on for keyless access and for a complete teardown.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const course = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bicep = readFileSync(join(course, "azure/main.bicep"), "utf8");
const config = JSON.parse(readFileSync(join(course, "azure/config.json"), "utf8"));

/** Top-level `resource <symbol> '<type>@<version>' = { … }` blocks, keyed by symbol. */
const resources = Object.fromEntries(
  [...bicep.matchAll(/^resource (\w+) '([^@']+)@([^']+)' = \{([\s\S]*?)^\}/gm)].map(([, symbol, type, version, body]) => [symbol, { type, version, body }]),
);
const ofType = (type) => Object.entries(resources).filter(([, r]) => r.type === type);
const roleIds = Object.fromEntries([...bicep.matchAll(/^\s+(\w+): '([0-9a-f-]{36})'$/gm)].map(([, name, id]) => [name, id]));
const assignments = ofType("Microsoft.Authorization/roleAssignments").map(([symbol, r]) => ({
  symbol,
  scope: /scope: (\w+)/.exec(r.body)?.[1],
  principal: /principalId: ([\w.]+)/.exec(r.body)?.[1],
  // The role actually granted is the GUID in roleDefinitionId, not whatever the assignment's name was built from.
  roleId: roleIds[/roleDefinitionId: subscriptionResourceId\('Microsoft\.Authorization\/roleDefinitions', roles\.(\w+)\)/.exec(r.body)?.[1]] ?? /roleDefinitionId: [^\n]*'([0-9a-f-]{36})'/.exec(r.body)?.[1],
}));
// Built-in role IDs, checked against Microsoft Learn's Azure built-in roles page.
const ROLE = {
  searchIndexDataContributor: "8ebe5a00-799e-43f5-93ac-243d3dce84a7",
  searchServiceContributor: "7ca78c08-252a-4471-8644-bb5ff32d4ba0",
  cognitiveServicesOpenAIUser: "5e0bd9bd-7b93-4f28-af87-19fc36ad61bd",
  storageBlobDataReader: "2a2b9908-6ea1-4ae2-8e65-a410df84e7d1",
  storageBlobDataContributor: "ba92f5b4-2d11-453d-a403-e96b0029c9fe",
};

describe("azure/main.bicep", () => {
  test("creates exactly the course's billable resources: search, Azure OpenAI and one storage account", () => {
    expect(ofType("Microsoft.Search/searchServices")).toHaveLength(1);
    expect(ofType("Microsoft.CognitiveServices/accounts")).toHaveLength(1);
    expect(ofType("Microsoft.Storage/storageAccounts")).toHaveLength(1);
  });

  test("every top-level resource that can bill carries the course tags, so the verify sweep finds it", () => {
    for (const type of ["Microsoft.Search/searchServices", "Microsoft.CognitiveServices/accounts", "Microsoft.Storage/storageAccounts"])
      for (const [symbol, r] of ofType(type)) expect(r.body, `${symbol} must be tagged`).toMatch(/^\s+tags: tags$/m);
  });

  test("keys are off everywhere: local auth disabled on search and Azure OpenAI, shared keys and anonymous blobs off", () => {
    for (const type of ["Microsoft.Search/searchServices", "Microsoft.CognitiveServices/accounts"])
      for (const [symbol, r] of ofType(type)) expect(r.body, symbol).toMatch(/disableLocalAuth: true/);
    const [, storage] = ofType("Microsoft.Storage/storageAccounts")[0];
    expect(storage.body).toMatch(/allowSharedKeyAccess: false/);
    expect(storage.body).toMatch(/allowBlobPublicAccess: false/);
    expect(storage.body).toMatch(/minimumTlsVersion: 'TLS1_2'/);
    expect(storage.body).toMatch(/kind: 'StorageV2'/);
    const [, container] = ofType("Microsoft.Storage/storageAccounts/blobServices/containers")[0];
    expect(container.body).toMatch(/publicAccess: 'None'/);
    expect(bicep).not.toMatch(/listKeys\(|AccountKey=|apiKey/);
  });

  test("search is Basic with a system-assigned identity and the semantic ranker on its free plan", () => {
    const [, search] = ofType("Microsoft.Search/searchServices")[0];
    expect(search.body).toMatch(/sku: \{ name: 'basic' \}/);
    expect(search.body).toMatch(/identity: \{ type: 'SystemAssigned' \}/);
    expect(search.body).toMatch(/semanticSearch: 'free'/);
    expect(search.body).toMatch(/replicaCount: 1/);
    expect(search.body).toMatch(/partitionCount: 1/);
  });

  test("role assignments grant exactly the intended roles, by roleDefinitionId", () => {
    expect(roleIds).toMatchObject(ROLE);
    const granted = assignments.map((a) => `${a.principal} ${a.scope} ${a.roleId}`).sort();
    expect(granted).toEqual(
      [
        `principalId openai ${ROLE.cognitiveServicesOpenAIUser}`,
        `principalId search ${ROLE.searchIndexDataContributor}`,
        `principalId search ${ROLE.searchServiceContributor}`,
        `principalId storage ${ROLE.storageBlobDataContributor}`,
        `search.identity.principalId openai ${ROLE.cognitiveServicesOpenAIUser}`,
        `search.identity.principalId storage ${ROLE.storageBlobDataReader}`,
      ].sort(),
    );
  });

  test("the search identity holds only Storage Blob Data Reader and Cognitive Services OpenAI User; nothing broader is granted", () => {
    const allowed = new Set(Object.values(ROLE));
    for (const a of assignments) expect(allowed.has(a.roleId), `${a.symbol} grants ${a.roleId}`).toBe(true);
    const search = assignments.filter((a) => a.principal === "search.identity.principalId").map((a) => a.roleId).sort();
    expect(search).toEqual([ROLE.storageBlobDataReader, ROLE.cognitiveServicesOpenAIUser].sort());
    // Owner, Contributor, User Access Administrator and the storage write roles never appear for the service identity.
    for (const broad of ["8e3af657-a8ff-443c-a75c-2fe8c4bcb635", "b24988ac-6180-42a0-ab88-20f7382dd24c", "18d7d88d-d35e-4fb5-a5c3-7773c20a72d9", ROLE.storageBlobDataContributor, "b7e6dc6d-f1e8-4753-8033-0f276bb0955b"])
      expect(search).not.toContain(broad);
    for (const a of assignments) expect(["search", "openai", "storage"], a.symbol).toContain(a.scope);
  });

  test("outputs what the live steps read from course/.azure/env.json", () => {
    for (const name of ["searchEndpoint", "openaiEndpoint", "embeddingDeployment", "chatDeployment", "storageAccountId", "blobEndpoint", "storageContainer"])
      expect(bicep).toMatch(new RegExp(`^output ${name} string = `, "m"));
    expect(bicep).toMatch(/^param storageContainer string/m);
    expect(config.storage.container).toMatch(/^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){2,62}$/); // a valid container name
  });
});
