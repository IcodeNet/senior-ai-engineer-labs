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
  const { sku, replicaCount: r, partitionCount: p } = spec;
  if (sku === "free") {
    if (r !== 1 || p !== 1) throw new RangeError("the Free tier cannot be scaled");
    return 0;
  }
  if (!Number.isInteger(r) || r < 1 || r > 12) throw new RangeError(`replicaCount must be 1–12, got ${r}`);
  if (!PARTITIONS.includes(p)) throw new RangeError(`partitionCount must be one of ${PARTITIONS.join(", ")}, got ${p}`);
  if (sku === "basic" && r > 3) throw new RangeError("Basic allows at most 3 replicas");
  return r * p;
}

/** Hourly and 30-day cost of a dedicated service at a list price per search unit hour, rounded to the cent. */
export function serviceCost(spec: SearchServiceSpec, unitHourPrice: number): { units: number; hourly: number; thirtyDays: number } {
  if (!Number.isFinite(unitHourPrice) || unitHourPrice < 0) throw new RangeError("unitHourPrice must be a non-negative number");
  const units = searchUnits(spec);
  const round = (x: number) => Math.round(x * 100) / 100;
  return { units, hourly: round(units * unitHourPrice), thirtyDays: round(units * unitHourPrice * 24 * 30) };
}

/** Review a search service definition against the course's rules: keyless, identity for indexers, one unit, tagged, no surprise billing. */
export function reviewSearchService(spec: SearchServiceSpec): Finding[] {
  const findings: Finding[] = [];
  if (spec.sku === "free")
    findings.push({ rule: "free-tier", message: "Free has no managed identity, so a keyless indexer cannot read Blob storage; use Basic" });
  if (spec.disableLocalAuth !== true) findings.push({ rule: "local-auth", message: "set disableLocalAuth: true so only Microsoft Entra ID tokens are accepted" });
  if (spec.identity !== "SystemAssigned")
    findings.push({ rule: "identity", message: "give the service a system-assigned identity; indexers use it for Blob storage and Azure OpenAI" });
  if (spec.semanticSearch === "standard")
    findings.push({ rule: "semantic-billing", message: "the standard semantic ranker plan bills per request after the free allowance; the free plan fails instead" });
  const missing = REQUIRED_TAGS.filter((t) => !spec.tags[t]);
  if (missing.length) findings.push({ rule: "tags", message: `missing tags ${missing.join(", ")}: shutdown and verify find course resources by tag` });
  if (spec.sku !== "free" && searchUnits(spec) > 1)
    findings.push({ rule: "capacity", message: `${searchUnits(spec)} search units multiply the hourly charge; the course needs 1` });
  return findings;
}

/** GET /servicestats: what the service holds against its tier's limits. */
export async function serviceUsage(http: Http, endpoint: string): Promise<ServiceUsage> {
  const response = await http({ method: "GET", url: `${endpoint}/servicestats?api-version=${SEARCH_API}`, audience: "search" });
  if (response.status !== 200) throw new Error(`service statistics failed: ${response.status} ${azureMessage(response)}`.trim());
  const counters = response.body?.counters ?? {};
  const read = (name: string): Usage => {
    const counter = counters[name];
    if (!counter || typeof counter.usage !== "number") throw new Error(`service statistics has no ${name} counter`);
    return { used: counter.usage, quota: counter.quota ?? null };
  };
  return {
    indexes: read("indexesCount"),
    indexers: read("indexersCount"),
    dataSources: read("dataSourcesCount"),
    storageBytes: read("storageSize"),
    vectorIndexBytes: read("vectorIndexSize"),
  };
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

const FIELDS = {
  plan: ["account", "project", "connections", "roleAssignments"],
  account: ["kind", "sku", "identity", "allowProjectManagement", "customSubDomainName", "disableLocalAuth"],
  project: ["name", "identity"],
  connection: ["name", "category", "authType", "target", "audience", "isSharedToAll"],
  role: ["principal", "role", "on"],
} as const;

/**
 * Review a Foundry project plan before any deployment. It checks the Foundry resource (kind AIServices, sku S0, project management,
 * a managed identity, a custom subdomain, keys off), the project's system-assigned identity, exactly one RemoteTool connection to a
 * knowledge base's MCP endpoint that authenticates as the project identity with no stored credentials, and exactly the two role
 * assignments in FOUNDRY_ROLES. Every rule is an exact match: an unknown field, value or role is a finding. Only own string-keyed
 * properties are read, and every value is type-checked. It never throws: input that can't be read gives one invalid-plan finding.
 */
export function foundryPlanProblems(plan: FoundryPlan): FoundryFinding[] {
  try {
    // Check a snapshot, not the input: every own property is read exactly once, so every check sees the same values even
    // if a getter changes, and keys that a plain JSON plan can't have (symbol or non-enumerable) are findings. The snapshot
    // isn't returned: a caller that deploys the original object reads it again, so deploy a plain JSON plan.
    const hidden: string[] = [];
    const copy = snapshotPlan(plan, "plan", hidden, new Set(), 0);
    return [...hidden.map((path) => ({ rule: "unknown-field", severity: "error" as const, message: `${path} has a symbol or non-enumerable key: a plan is plain data, so every field must be an ordinary one` })), ...checkFoundryPlan(copy)];
  } catch (e) {
    // Exotic input (a getter or a Proxy trap that throws): one finding, never an exception.
    let detail = "an unreadable value";
    try {
      if (e instanceof Error && typeof e.message === "string") detail = e.message;
    } catch {
      // keep the generic detail
    }
    return [{ rule: "invalid-plan", severity: "error", message: `plan could not be read: ${detail}` }];
  }
}

/**
 * A plain copy of the plan: each own enumerable string-keyed property read once, arrays copied index by index (a hole
 * becomes undefined, which the checks then refuse), and primitives and functions kept as they are, so a wrong type still
 * gives its finding. Symbol and non-enumerable keys are recorded in `hidden`. A cycle or a very deep plan is refused.
 */
function snapshotPlan(value: unknown, path: string, hidden: string[], seen: Set<object>, depth: number): unknown {
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value) || depth > 16) throw new Error("the plan refers to itself or is nested too deeply");
  seen.add(value);
  let copy: unknown;
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (let i = 0; i < value.length; i++) out.push(Object.hasOwn(value, i) ? snapshotPlan(value[i], `${path}[${i}]`, hidden, seen, depth + 1) : undefined);
    for (const key of Reflect.ownKeys(value)) if (typeof key === "symbol" || (key !== "length" && !/^\d+$/.test(key))) hidden.push(`${path}`);
    copy = out;
  } else {
    const out: Record<string, unknown> = {};
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (typeof key === "symbol" || !descriptor?.enumerable) {
        hidden.push(`${path}`);
        continue;
      }
      out[key] = snapshotPlan((value as Record<string, unknown>)[key], `${path}.${key}`, hidden, seen, depth + 1);
    }
    copy = out;
  }
  seen.delete(value);
  return copy;
}

function checkFoundryPlan(plan: unknown): FoundryFinding[] {
  const findings: FoundryFinding[] = [];
  const error = (rule: string, message: string) => findings.push({ rule, severity: "error", message });
  const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
  const own = (o: unknown, key: string): unknown => (isObject(o) && Object.hasOwn(o, key) ? o[key] : undefined);
  const str = (o: unknown, key: string): string | undefined => {
    const v = own(o, key);
    return typeof v === "string" ? v : undefined;
  };
  /** Every own key must be a known field, so a misspelt or extra setting is never ignored silently. */
  const onlyKnown = (o: Record<string, unknown>, allowed: readonly string[], where: string) => {
    for (const key of Object.keys(o)) if (!allowed.includes(key)) error("unknown-field", `${where} has an unknown field "${key}": use only ${allowed.join(", ")}`);
  };
  /** A list: anything that isn't an array is a finding, and elements that aren't objects are findings and are skipped. */
  const list = (key: string): Record<string, unknown>[] => {
    const v = own(plan, key);
    if (!Array.isArray(v)) {
      error("invalid-plan", `${key} must be a list`);
      return [];
    }
    return v.filter((item, i) => (isObject(item) ? true : (error("invalid-plan", `${key}[${i}] must be an object`), false)));
  };
  const identityOf = (o: unknown, where: string): string => {
    const v = own(o, "identity");
    if (v === undefined) return "None";
    if (typeof v === "string" && (FOUNDRY_IDENTITY_TYPES as readonly string[]).includes(v)) return v;
    error("invalid-plan", `${where}.identity must be one of ${FOUNDRY_IDENTITY_TYPES.join("; ")}`);
    return "None";
  };

  if (!isObject(plan)) {
    error("invalid-plan", "the plan must be an object with account, project, connections and roleAssignments");
    return findings;
  }
  onlyKnown(plan, FIELDS.plan, "the plan");

  // The Foundry resource.
  const account = own(plan, "account");
  if (!isObject(account)) error("invalid-plan", "account must be an object with the Foundry resource's settings");
  else onlyKnown(account, FIELDS.account, "account");
  if (str(account, "kind") !== FOUNDRY.accountKind) error("wrong-kind", `set the account's kind to "${FOUNDRY.accountKind}": a Foundry resource is a Microsoft.CognitiveServices account of that kind`);
  if (str(account, "sku") !== FOUNDRY.accountSku) error("wrong-sku", `set the account's sku to "${FOUNDRY.accountSku}"`);
  if (own(account, "allowProjectManagement") !== true) error("no-project-management", "set allowProjectManagement: true: projects are child resources only when it's on, and it can't be changed after the resource is created");
  if (identityOf(account, "account") === "None") error("no-account-identity", "give the account a managed identity: project creation fails without one");
  const subdomain = str(account, "customSubDomainName");
  if (subdomain === undefined || !/^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/.test(subdomain))
    error("no-custom-subdomain", "set customSubDomainName to a globally unique name of 2 to 64 lowercase letters, numbers and hyphens: token-based authentication uses it");
  if (own(account, "disableLocalAuth") !== true) error("keys-enabled", "set disableLocalAuth: true, so callers present Microsoft Entra ID tokens and API keys are refused");

  // The project.
  const project = own(plan, "project");
  if (!isObject(project)) error("invalid-plan", "project must be an object with the project's name and identity");
  else onlyKnown(project, FIELDS.project, "project");
  const projectName = str(project, "name");
  if (projectName === undefined || projectName.length < 2 || projectName.length > 64 || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(projectName))
    error("invalid-name", "the project's name must be 2 to 64 characters, start with a letter or number, and use only letters, numbers, _, . and -");
  const projectIdentity = identityOf(project, "project");
  if (!projectIdentity.startsWith("SystemAssigned")) error("no-project-identity", "give the project a system-assigned identity: the knowledge-base connection authenticates as it");

  // The knowledge-base connection.
  const connections = list("connections");
  const names = new Set<string>();
  let kbConnections = 0;
  connections.forEach((c, i) => {
    const label = str(c, "name") ?? `connections[${i}]`;
    onlyKnown(c, [...FIELDS.connection, "credentials"], label);
    const name = str(c, "name");
    if (name === undefined || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{2,32}$/.test(name)) error("invalid-name", `${label}: a connection name is 3 to 33 letters, numbers, _ and -, starting with a letter or number`);
    else if (names.has(name)) error("duplicate-connection", `two connections are named ${name}: a project's connection names are unique`);
    else names.add(name);
    if (str(c, "category") !== FOUNDRY.connectionCategory) {
      error("unexpected-connection", `${label} has category ${JSON.stringify(own(c, "category"))}: this plan holds only the ${FOUNDRY.connectionCategory} connection to the knowledge base`);
      return;
    }
    kbConnections++;
    if (str(c, "authType") !== FOUNDRY.connectionAuthType)
      error("wrong-auth-type", `${label} must use authType "${FOUNDRY.connectionAuthType}", so the agent reaches Foundry IQ as the project's managed identity and no secret is stored`);
    if (Object.hasOwn(c, "credentials")) error("stored-credential", `${label} declares credentials: a ${FOUNDRY.connectionAuthType} connection stores none, so remove them`);
    if (str(c, "audience") !== FOUNDRY.searchAudience) error("wrong-audience", `${label} must request tokens for the audience ${FOUNDRY.searchAudience}`);
    const shared = own(c, "isSharedToAll");
    if (shared !== undefined && typeof shared !== "boolean") error("invalid-plan", `${label}: isSharedToAll must be true or false`);
    const target = str(c, "target");
    if (target === undefined || !isKnowledgeBaseMcpUrl(target))
      error("wrong-target", `${label} must target https://<service>.search.windows.net/knowledgebases/<knowledge base>/mcp?api-version=${FOUNDRY.knowledgeBaseMcpApiVersion}, with nothing else in the URL`);
  });
  if (kbConnections === 0) error("no-kb-connection", `add a ${FOUNDRY.connectionCategory} connection to the knowledge base's MCP endpoint: the agent's knowledge_base_retrieve tool uses it`);
  else if (kbConnections > 1) error("duplicate-connection", `the plan holds ${kbConnections} ${FOUNDRY.connectionCategory} connections: the agent uses exactly one`);

  // Roles: exactly the ones in FOUNDRY_ROLES.
  const roles = list("roleAssignments");
  const held = new Set<string>();
  roles.forEach((r, i) => {
    onlyKnown(r, FIELDS.role, `roleAssignments[${i}]`);
    const principal = str(r, "principal");
    const role = str(r, "role");
    const on = str(r, "on");
    if (principal === undefined || role === undefined || on === undefined) {
      error("invalid-plan", `roleAssignments[${i}]: principal, role and on must be strings`);
      return;
    }
    const key = `${principal}|${role}|${on}`;
    if (!FOUNDRY_ROLES.some((x) => `${x.principal}|${x.role}|${x.on}` === key)) error("excess-role", `${principal} doesn't need ${role} on ${on}: the plan holds only ${FOUNDRY_ROLES.map((x) => `${x.role} for ${x.principal} on ${x.on}`).join(" and ")}`);
    else if (held.has(key)) error("duplicate-role", `${role} for ${principal} on ${on} appears twice`);
    held.add(key);
  });
  for (const x of FOUNDRY_ROLES)
    if (!held.has(`${x.principal}|${x.role}|${x.on}`))
      error("missing-role", x.principal === "project" ? `the project identity needs ${x.role} on the search service to retrieve from the knowledge base` : `the builder needs ${x.role} on the Foundry resource to build and test agents`);
  return findings;
}

/** Exactly https://<service>.search.windows.net/knowledgebases/<name>/mcp?api-version=<the documented version>. */
function isKnowledgeBaseMcpUrl(target: string): boolean {
  if (!URL.canParse(target)) return false;
  const u = new URL(target);
  if (u.protocol !== "https:" || u.username !== "" || u.password !== "" || u.port !== "" || u.hash !== "") return false;
  if (!/^[a-z0-9][a-z0-9-]{0,58}[a-z0-9]\.search\.windows\.net$/.test(u.hostname)) return false;
  if (!/^\/knowledgebases\/[A-Za-z0-9][A-Za-z0-9_-]*\/mcp$/.test(u.pathname)) return false;
  // The query as written, not as URLSearchParams decodes it, so ?api%2Dversion=… isn't taken for ?api-version=….
  return u.search === `?api-version=${FOUNDRY.knowledgeBaseMcpApiVersion}` && target === u.href;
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
