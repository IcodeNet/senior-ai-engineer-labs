/** What a principal needs to do against one search service. */
export type Need = "query" | "load" | "manage-objects" | "elevated-read" | "view-definitions";
/** What a role allows: the needs, plus the powers a least-privilege plan watches for. */
export type Capability = Need | "read-keys" | "manage-service" | "assign-roles";
export type Role = "Owner" | "Contributor" | "Reader" | "Search Service Contributor" | "Search Index Data Contributor" | "Search Index Data Reader";

/** Built-in role definition ids for the three search roles. */
export const ROLE_IDS = {
  "Search Index Data Reader": "1407120a-92aa-4202-b7e9-c0e197c71c8f",
  "Search Index Data Contributor": "8ebe5a00-799e-43f5-93ac-243d3dce84a7",
  "Search Service Contributor": "7ca78c08-252a-4471-8644-bb5ff32d4ba0",
} as const;

/** What each built-in role grants on a search service, from Microsoft Learn's role descriptions. */
export const GRANTS: Record<Role, readonly Capability[]> = {
  Owner: ["manage-service", "assign-roles", "read-keys", "view-definitions"],
  Contributor: ["manage-service", "read-keys", "view-definitions"],
  Reader: ["view-definitions"],
  "Search Service Contributor": ["manage-service", "manage-objects", "read-keys", "view-definitions"],
  "Search Index Data Contributor": ["query", "load", "elevated-read"],
  "Search Index Data Reader": ["query"],
};

/** The smallest set of built-in roles that covers the needs. */
export function minimalRoles(needs: Need[]): Role[] {
  const want = new Set(needs);
  for (const n of want) if (!["query", "load", "manage-objects", "elevated-read", "view-definitions"].includes(n)) throw new Error(`unknown need: ${n}`);
  const roles: Role[] = [];
  if (want.has("load") || want.has("elevated-read")) roles.push("Search Index Data Contributor");
  else if (want.has("query")) roles.push("Search Index Data Reader");
  if (want.has("manage-objects")) roles.push("Search Service Contributor");
  else if (want.has("view-definitions")) roles.push("Reader");
  return roles;
}

export type Scope = "index" | "service" | "resourceGroup" | "subscription";
export interface Principal {
  name: string;
  kind: "managedIdentity" | "servicePrincipal" | "user";
  needs: Need[];
  roles: { role: Role; scope: Scope }[];
  /** True when this principal's code sends an api-key header. */
  usesApiKey?: boolean;
}
export interface AccessPlan {
  service: {
    disableLocalAuth?: boolean;
    authOptions?: unknown;
    publicNetworkAccess?: "Enabled" | "Disabled" | "SecuredByPerimeter";
    identity?: "SystemAssigned" | "UserAssigned" | "None";
    /** True when indexers, skills or vectorizers call other Azure resources. */
    outboundCalls?: boolean;
  };
  principals: Principal[];
}
export interface Finding {
  rule: string;
  severity: "error" | "warning" | "info";
  message: string;
}

/** Review a plan for keyless access and least privilege. Errors block a deployment; warnings need a reason. */
export function validateAccessPlan(plan: AccessPlan): Finding[] {
  const findings: Finding[] = [];
  const add = (rule: string, severity: Finding["severity"], message: string) => findings.push({ rule, severity, message });
  const s = plan.service;
  if (s.disableLocalAuth !== true) add("keys-enabled", "error", "set disableLocalAuth: true so API keys are refused");
  if (s.disableLocalAuth === true && s.authOptions !== undefined) add("auth-options-conflict", "error", "authOptions cannot be set when disableLocalAuth is true");
  if (s.outboundCalls && (s.identity ?? "None") === "None") add("no-managed-identity", "error", "outbound calls need a managed identity, not stored keys");
  if (s.publicNetworkAccess !== "Disabled") add("public-network", "info", "the public endpoint is open; a private endpoint is a separate, billed design decision");
  const names = new Set<string>();
  for (const p of plan.principals) {
    if (names.has(p.name)) add("duplicate-principal", "error", `${p.name} appears twice`);
    names.add(p.name);
    if (p.usesApiKey) add("api-key-used", "error", `${p.name} sends an API key; use a Microsoft Entra ID token`);
    const granted = new Set(p.roles.flatMap((r) => GRANTS[r.role]));
    for (const need of p.needs) if (!granted.has(need)) add("missing-role", "error", `${p.name} needs ${need}: assign ${minimalRoles([need]).join(" or ")}`);
    const minimal = new Set(minimalRoles(p.needs));
    for (const { role, scope } of p.roles) {
      if (!minimal.has(role)) {
        const risky = GRANTS[role].some((c) => c === "read-keys" || c === "assign-roles");
        add("excess-role", risky ? "error" : "warning", `${p.name} does not need ${role}${risky ? " (it can read admin keys or assign roles)" : ""}`);
      }
      if (scope === "resourceGroup" || scope === "subscription") add("broad-scope", "warning", `${p.name} has ${role} at ${scope} scope; scope it to the search service`);
    }
  }
  return findings;
}

/** Problems with the headers of one data-plane request, as the service would treat them. */
export function requestAuthProblems(headers: Record<string, string>): string[] {
  const lower = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const problems: string[] = [];
  const key = lower.has("api-key");
  const bearer = /^Bearer \S+$/.test(lower.get("authorization") ?? "");
  if (key) problems.push("api-key header present: keys must not be used");
  if (key && bearer) problems.push("with both, the service authenticates with the key and ignores the token");
  if (!bearer) problems.push("no Bearer token in Authorization");
  return problems;
}

/** The access plan that azure/main.bicep implements for the course. */
export const COURSE_PLAN: AccessPlan = {
  service: { disableLocalAuth: true, publicNetworkAccess: "Enabled", identity: "SystemAssigned", outboundCalls: true },
  principals: [
    {
      name: "learner",
      kind: "user",
      needs: ["query", "load", "manage-objects"],
      roles: [
        { role: "Search Index Data Contributor", scope: "service" },
        { role: "Search Service Contributor", scope: "service" },
      ],
    },
  ],
};

// A private-endpoint plan (theory made checkable). The course never deploys one: Private Link is billed per endpoint-hour.

/** The shared private link each outbound call needs, from Microsoft Learn's supported resource types. */
export const OUTBOUND_LINKS = {
  storageBlob: { resourceType: "Microsoft.Storage/storageAccounts", groupId: "blob", target: "storage", role: "Storage Blob Data Reader" },
  azureOpenAI: { resourceType: "Microsoft.CognitiveServices/accounts", groupId: "openai_account", target: "openai", role: "Cognitive Services OpenAI User" },
} as const;
export const SEARCH_PRIVATE_DNS_ZONE = "privatelink.search.windows.net";

export interface PrivatePlan {
  service: { sku: string; publicNetworkAccess?: string; disableLocalAuth?: boolean; identity?: "SystemAssigned" | "UserAssigned" | "None" };
  privateEndpoints: { name: string; groupIds: string[]; vnet: string; dnsZone?: string }[];
  privateDnsZones: { name: string; linkedVnets: string[] }[];
  /** What the search service calls outbound: indexers reading Blob storage, skills and vectorizers calling Azure OpenAI. */
  outbound: { storageBlob?: boolean; azureOpenAI?: boolean };
  sharedPrivateLinks: { name: string; resourceType: string; groupId: string; status: "Pending" | "Approved" | "Rejected" | "Disconnected" }[];
  /** Role assignments; principal "search" is the search service's own managed identity. */
  roleAssignments: { principal: string; role: string; on: "search" | "storage" | "openai" }[];
  /** The app identity that queries the index. */
  appPrincipal: string;
}

/**
 * Review a private-endpoint plan for Azure AI Search. Each finding gives a plain reason. Network isolation is checked
 * together with identity: a private plan still needs keys disabled and every role assigned.
 */
export function privatePlanProblems(plan: PrivatePlan): Finding[] {
  const findings: Finding[] = [];
  const error = (rule: string, message: string) => findings.push({ rule, severity: "error", message });
  const s = plan.service;
  if (s.sku.toLowerCase() === "free") error("tier-too-low", "private endpoints need Basic or higher; the Free tier doesn't support them");
  if ((s.publicNetworkAccess ?? "").toLowerCase() !== "disabled") error("public-network", 'set publicNetworkAccess to "Disabled": otherwise the public endpoint still admits requests from the internet');
  if (s.disableLocalAuth !== true) error("keys-enabled", "set disableLocalAuth: true: a private network limits where requests come from, not who sends them, so API keys must still be refused");

  const inbound = plan.privateEndpoints.filter((pe) => pe.groupIds.includes("searchService"));
  for (const pe of plan.privateEndpoints)
    for (const g of pe.groupIds) if (g !== "searchService") error("wrong-group-id", `${pe.name} targets "${g}": a search service's private endpoint uses the groupId "searchService"`);
  if (inbound.length === 0) error("no-private-endpoint", 'add a private endpoint with groupId "searchService", so clients in the virtual network can reach the service once public access is off');
  const zone = plan.privateDnsZones.find((z) => z.name.toLowerCase() === SEARCH_PRIVATE_DNS_ZONE);
  if (!zone) error("dns-zone-missing", `add the private DNS zone ${SEARCH_PRIVATE_DNS_ZONE}, so <service>.search.windows.net resolves to the private IP address`);
  for (const pe of inbound) {
    if (zone && !zone.linkedVnets.includes(pe.vnet)) error("dns-zone-not-linked", `link ${SEARCH_PRIVATE_DNS_ZONE} to ${pe.vnet}, or clients in that virtual network resolve the public address`);
    if ((pe.dnsZone ?? "").toLowerCase() !== SEARCH_PRIVATE_DNS_ZONE) error("dns-zone-not-attached", `attach ${SEARCH_PRIVATE_DNS_ZONE} to ${pe.name} with a private DNS zone group, so its A record is registered`);
  }

  const identity = s.identity ?? "None";
  for (const [need, link] of Object.entries(OUTBOUND_LINKS) as [keyof typeof OUTBOUND_LINKS, (typeof OUTBOUND_LINKS)[keyof typeof OUTBOUND_LINKS]][]) {
    if (!plan.outbound[need]) continue;
    const spl = plan.sharedPrivateLinks.find((l) => l.resourceType.toLowerCase() === link.resourceType.toLowerCase() && l.groupId === link.groupId);
    if (!spl) error("no-shared-private-link", `${need} calls go outbound: add a shared private link to ${link.resourceType} with groupId "${link.groupId}" (a private endpoint covers inbound traffic only)`);
    else if (spl.status !== "Approved") error("shared-private-link-not-approved", `${spl.name} is ${spl.status}: the owner of the target ${link.target} resource must approve its private endpoint connection before the search service can use it`);
    if (identity === "None") error("no-managed-identity", `${need} calls need the search service's managed identity, not stored keys`);
    if (!plan.roleAssignments.some((r) => r.principal === "search" && r.role === link.role && r.on === link.target)) error("missing-role", `the search service's identity needs ${link.role} on the ${link.target} resource: a shared private link opens the network path, a role grants the access`);
  }
  for (const l of plan.sharedPrivateLinks) {
    const known = (Object.keys(OUTBOUND_LINKS) as (keyof typeof OUTBOUND_LINKS)[]).some((need) => plan.outbound[need] && OUTBOUND_LINKS[need].resourceType.toLowerCase() === l.resourceType.toLowerCase() && OUTBOUND_LINKS[need].groupId === l.groupId);
    if (!known) error("unknown-shared-private-link", `${l.name} uses groupId "${l.groupId}" for ${l.resourceType}, which this plan's outbound calls don't need`);
  }
  if (!plan.roleAssignments.some((r) => r.principal === plan.appPrincipal && r.role === "Search Index Data Reader" && r.on === "search"))
    error("missing-role", `${plan.appPrincipal} needs Search Index Data Reader on the search service: a caller inside the virtual network still needs a role`);
  return findings;
}

/** The plan that private-endpoint.bicep declares. */
export const NORTHBANK_PRIVATE_PLAN: PrivatePlan = {
  service: { sku: "basic", publicNetworkAccess: "disabled", disableLocalAuth: true, identity: "SystemAssigned" },
  privateEndpoints: [{ name: "pe-search", groupIds: ["searchService"], vnet: "vnet-saiel", dnsZone: SEARCH_PRIVATE_DNS_ZONE }],
  privateDnsZones: [{ name: SEARCH_PRIVATE_DNS_ZONE, linkedVnets: ["vnet-saiel"] }],
  outbound: { storageBlob: true, azureOpenAI: true },
  sharedPrivateLinks: [
    { name: "spl-blob", resourceType: "Microsoft.Storage/storageAccounts", groupId: "blob", status: "Approved" },
    { name: "spl-openai", resourceType: "Microsoft.CognitiveServices/accounts", groupId: "openai_account", status: "Approved" },
  ],
  roleAssignments: [
    { principal: "faq-api", role: "Search Index Data Reader", on: "search" },
    { principal: "search", role: "Storage Blob Data Reader", on: "storage" },
    { principal: "search", role: "Cognitive Services OpenAI User", on: "openai" },
  ],
  appPrincipal: "faq-api",
};
