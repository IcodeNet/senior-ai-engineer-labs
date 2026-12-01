import { SEARCH_API, azureMessage, type Http } from "./azure.ts";

export type Sku = "free" | "basic" | "standard" | "standard2" | "standard3" | "storage_optimized_l1" | "storage_optimized_l2";

/** The parts of a `Microsoft.Search/searchServices` resource that decide cost and access, as Bicep or ARM declares them. */
export interface SearchServiceSpec {
  sku: Sku;
  replicaCount: number;
  partitionCount: number;
  semanticSearch: "free" | "standard";
  disableLocalAuth: boolean;
  identity: "SystemAssigned" | "None";
  tags: Record<string, string>;
}

export interface Finding {
  rule: "free-tier" | "local-auth" | "identity" | "semantic-billing" | "tags" | "capacity";
  message: string;
}

export interface Usage {
  used: number;
  quota: number | null;
}
export interface ServiceUsage {
  indexes: Usage;
  indexers: Usage;
  dataSources: Usage;
  storageBytes: Usage;
  vectorIndexBytes: Usage;
}

const PARTITIONS = [1, 2, 3, 4, 6, 12];
const REQUIRED_TAGS = ["course", "owner", "expiresAt"];

/** Search units are replicas × partitions. Partitions come in 1, 2, 3, 4, 6 or 12; Basic allows up to 3 replicas. */
export function searchUnits(spec: Pick<SearchServiceSpec, "sku" | "replicaCount" | "partitionCount">): number {
  // TODO: replicas × partitions; validate partitions (1, 2, 3, 4, 6, 12), replicas 1–12, Basic at most 3 replicas, Free is 0 units and cannot scale.
  throw new Error("Not implemented: searchUnits");
}

/** Hourly and 30-day cost of a dedicated service at a list price per search unit hour, rounded to the cent. */
export function serviceCost(spec: SearchServiceSpec, unitHourPrice: number): { units: number; hourly: number; thirtyDays: number } {
  // TODO: units × price per hour, and × 24 × 30; round to the cent; reject a negative or non-finite price.
  throw new Error("Not implemented: serviceCost");
}

/** Review a search service definition against the course's rules: keyless, identity for indexers, one unit, tagged, no surprise billing. */
export function reviewSearchService(spec: SearchServiceSpec): Finding[] {
  // TODO: one finding per broken rule: free-tier, local-auth, identity, semantic-billing, tags, capacity.
  throw new Error("Not implemented: reviewSearchService");
}

/** GET /servicestats: what the service holds against its tier's limits. */
export async function serviceUsage(http: Http, endpoint: string): Promise<ServiceUsage> {
  // TODO: GET /servicestats with audience search; map the counters to { used, quota }; throw on a non-200 or a missing counter.
  throw new Error("Not implemented: serviceUsage");
}

// A Foundry project plan (the infrastructure behind step 10.3's agent, made checkable). The course never deploys it.

/** The values Microsoft Learn documents for the Foundry resource, the project and the knowledge-base connection. */
export const FOUNDRY = {
  accountKind: "AIServices",
  accountSku: "S0",
  connectionCategory: "RemoteTool",
  connectionAuthType: "ProjectManagedIdentity",
  searchAudience: "https://search.azure.com/",
  knowledgeBaseMcpApiVersion: "2026-11-01-preview",
} as const;
/** The ARM identity types, exactly as written. */
export const FOUNDRY_IDENTITY_TYPES = ["None", "SystemAssigned", "UserAssigned", "SystemAssigned, UserAssigned"] as const;
/** The role assignments the plan needs, and the only ones it may hold: the project identity reads the knowledge base, the builder uses the project. */
export const FOUNDRY_ROLES = [
  { principal: "project", role: "Search Index Data Reader", on: "search" },
  { principal: "builder", role: "Foundry User", on: "account" },
] as const;

export interface FoundryPlan {
  account: { kind: string; sku: string; identity?: string; allowProjectManagement?: boolean; customSubDomainName?: string; disableLocalAuth?: boolean };
  project: { name: string; identity?: string };
  connections: { name: string; category: string; authType: string; target: string; audience?: string; isSharedToAll?: boolean; credentials?: unknown }[];
  roleAssignments: { principal: string; role: string; on: string }[];
}
export interface FoundryFinding {
  rule: string;
  severity: "error";
  message: string;
}

/**
 * Review a Foundry project plan before any deployment. It checks the Foundry resource (kind AIServices, sku S0, project management,
 * a managed identity, a custom subdomain, keys off), the project's system-assigned identity, exactly one RemoteTool connection to a
 * knowledge base's MCP endpoint that authenticates as the project identity with no stored credentials, and exactly the two role
 * assignments in FOUNDRY_ROLES. Every rule is an exact match: an unknown field, value or role is a finding. Only own string-keyed
 * properties are read, and every value is type-checked. It never throws: input that can't be read gives one invalid-plan finding.
 */
export function foundryPlanProblems(plan: FoundryPlan): FoundryFinding[] {
  // TODO: never throw: wrap the checks in try/catch; an exception → one invalid-plan finding "plan could not be read: <message>".
  // TODO: check a snapshot of the plan, with each own enumerable property read once (arrays index by index); a symbol or
  // TODO:   non-enumerable key is an unknown-field finding, and a cycle is unreadable.
  // TODO: read only own properties, check every type, and report any field not in the plan's shape as unknown-field.
  // TODO: account: wrong-kind (not AIServices), wrong-sku (not S0), no-project-management, no-account-identity, no-custom-subdomain
  // TODO:   (2 to 64 lowercase letters, numbers and hyphens), keys-enabled (disableLocalAuth not true).
  // TODO: project: invalid-name (2 to 64 characters, ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$), no-project-identity (not system-assigned).
  // TODO: connections: invalid-name, duplicate-connection, unexpected-connection (category not RemoteTool), wrong-auth-type
  // TODO:   (not ProjectManagedIdentity), stored-credential, wrong-audience, wrong-target (exactly the knowledge base MCP URL
  // TODO:   with the documented api-version and nothing else, compared as written so api%2Dversion is refused), no-kb-connection when there is none.
  // TODO: roleAssignments: exactly FOUNDRY_ROLES: excess-role, duplicate-role, missing-role.
  throw new Error("Not implemented: foundryPlanProblems");
}

/** The plan that foundry-project.bicep declares. */
export const NORTHBANK_FOUNDRY_PLAN: FoundryPlan = {
  account: { kind: "AIServices", sku: "S0", identity: "SystemAssigned", allowProjectManagement: true, customSubDomainName: "aif-saiel-northbank", disableLocalAuth: true },
  project: { name: "northbank", identity: "SystemAssigned" },
  connections: [
    {
      name: "northbank-kb-mcp",
      category: "RemoteTool",
      authType: "ProjectManagedIdentity",
      target: "https://srch-saiel.search.windows.net/knowledgebases/northbank-kb/mcp?api-version=2026-11-01-preview",
      audience: "https://search.azure.com/",
      isSharedToAll: true,
    },
  ],
  roleAssignments: [
    { principal: "project", role: "Search Index Data Reader", on: "search" },
    { principal: "builder", role: "Foundry User", on: "account" },
  ],
};
