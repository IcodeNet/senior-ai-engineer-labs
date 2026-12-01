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
/** The dedicated tiers (Bicep sku names) that support private endpoints and outbound shared private links. Free and Serverless don't; S3 HD is standard3 with hostingMode highDensity. */
export const PRIVATE_TIERS = ["basic", "standard", "standard2", "standard3", "storage_optimized_l1", "storage_optimized_l2"] as const;
/** The search service's identity types, as the ARM reference writes them. */
export const IDENTITY_TYPES = ["None", "SystemAssigned", "UserAssigned", "SystemAssigned, UserAssigned"] as const;

export interface PrivatePlan {
  service: { sku: string; hostingMode?: string; publicNetworkAccess?: string; disableLocalAuth?: boolean; identity?: (typeof IDENTITY_TYPES)[number] };
  privateEndpoints: { name: string; groupIds: string[]; vnet: string; dnsZone?: string }[];
  privateDnsZones: { name: string; linkedVnets: string[] }[];
  /** What the search service calls outbound: indexers reading Blob storage, skills and vectorizers calling Azure OpenAI. */
  outbound: { storageBlob?: boolean; azureOpenAI?: boolean };
  /** resourceId names the target resource; links to the same resource and groupId are duplicates. */
  sharedPrivateLinks: { name: string; resourceType: string; resourceId?: string; groupId: string; status: "Pending" | "Approved" | "Rejected" | "Disconnected" }[];
  /** Role assignments; principal "search" is the search service's own managed identity. */
  roleAssignments: { principal: string; role: string; on: "search" | "storage" | "openai" }[];
  /** The app identity that queries the index. */
  appPrincipal: string;
}

/**
 * Review a private-endpoint plan for Azure AI Search. Each finding gives a plain reason. Network isolation is checked
 * together with identity: a private plan still needs keys disabled and every role assigned. Over-privileged roles (an app
 * holding Owner, say) are validateAccessPlan's job; this validator checks the network-specific parts and the roles they need.
 * It reads every field as an own property (Object.hasOwn), so a plan made with Object.create counts as empty. A missing
 * list (privateEndpoints, privateDnsZones, sharedPrivateLinks, roleAssignments) means none, a missing outbound means no
 * outbound calls, and a missing identity means None. A list that isn't an array, an element that isn't an object, an
 * outbound flag that isn't a boolean or an identity type that isn't one of IDENTITY_TYPES is an invalid-plan finding, and
 * a field of the wrong type is a finding (invalid-plan, or that field's own rule); `name` is display-only and falls back
 * to the list position. A malformed outbound is checked as if every outbound call were needed. Input that can't be read at
 * all (a throwing getter or Proxy trap) gives a single invalid-plan finding. It never throws.
 */
export function privatePlanProblems(plan: PrivatePlan): Finding[] {
  try {
    return checkPrivatePlan(plan);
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

function checkPrivatePlan(plan: PrivatePlan): Finding[] {
  const findings: Finding[] = [];
  const error = (rule: string, message: string) => findings.push({ rule, severity: "error", message });
  const own = (o: unknown, key: string): unknown => (o !== null && typeof o === "object" && Object.hasOwn(o, key) ? (o as Record<string, unknown>)[key] : undefined);
  const str = (o: unknown, key: string): string | undefined => {
    const v = own(o, key);
    return typeof v === "string" ? v : undefined;
  };
  const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
  /** A top-level list: missing means empty, anything else that isn't an array is a finding. Elements that aren't objects are findings and are skipped. */
  const list = (key: string): Record<string, unknown>[] => {
    const v = own(plan, key);
    if (v === undefined) return [];
    if (!Array.isArray(v)) {
      error("invalid-plan", `${key} must be a list`);
      return [];
    }
    return v.filter((item, i) => (isObject(item) ? true : (error("invalid-plan", `${key}[${i}] must be an object`), false)));
  };
  const strings = (o: unknown, key: string): string[] => {
    const v = own(o, key);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  };

  const s = own(plan, "service");
  if (!isObject(s)) error("invalid-plan", "service must be an object with the search service's settings");
  // outbound: missing means no outbound calls. A malformed value is never read as "none": it is a finding, and the
  // calls it might describe are checked as if they were needed.
  const outbound = own(plan, "outbound");
  const outboundOk = outbound === undefined || isObject(outbound);
  if (!outboundOk) error("invalid-plan", "outbound must be an object of true or false flags, such as { storageBlob: true }");
  const needs = (Object.keys(OUTBOUND_LINKS) as (keyof typeof OUTBOUND_LINKS)[]).filter((need) => {
    if (!outboundOk) return true;
    const flag = own(outbound, need);
    if (flag === undefined || flag === false) return false;
    if (flag !== true) error("invalid-plan", `outbound.${need} must be true or false`);
    return true;
  });
  const endpoints = list("privateEndpoints");
  const zones = list("privateDnsZones");
  const links = list("sharedPrivateLinks");
  const roles = list("roleAssignments");
  const outboundNeeded = needs.length > 0 || links.length > 0;

  // Tier: only documented tiers; Free has no private endpoints, and S3 HD and Serverless have no outbound shared private links.
  const rawSku = own(s, "sku");
  const sku = typeof rawSku === "string" ? rawSku.trim().toLowerCase() : undefined;
  const rawMode = own(s, "hostingMode");
  if (rawMode !== undefined && typeof rawMode !== "string") error("invalid-plan", "hostingMode must be a string: default or highDensity");
  const highDensity = typeof rawMode === "string" && rawMode.trim().toLowerCase() === "highdensity";
  if (sku === undefined) error("unknown-tier", "the service's sku must be a tier name such as basic or standard");
  else if (sku === "free") error("tier-too-low", "private endpoints need Basic or higher; the Free tier doesn't support them");
  else if (sku === "serverless") {
    if (outboundNeeded) error("tier-too-low", "the Serverless tier doesn't support outbound shared private links (it supports an inbound private endpoint); use a dedicated tier, Basic or higher");
  } else if (!(PRIVATE_TIERS as readonly string[]).includes(sku)) error("unknown-tier", `"${rawSku}" is not a tier name; use one of ${PRIVATE_TIERS.join(", ")}`);
  else if (highDensity && sku !== "standard3") error("invalid-hosting-mode", `hostingMode highDensity applies only to standard3; ${sku} uses default`);
  else if (sku === "standard3" && highDensity && outboundNeeded) error("tier-too-low", "S3 HD (standard3 with hostingMode highDensity) doesn't support outbound shared private links; it still supports an inbound private endpoint");
  const pna = own(s, "publicNetworkAccess");
  if (typeof pna !== "string" || pna.trim().toLowerCase() !== "disabled") error("public-network", 'set publicNetworkAccess to the string "Disabled": otherwise the public endpoint still admits requests from the internet');
  if (own(s, "disableLocalAuth") !== true) error("keys-enabled", "set disableLocalAuth: true: a private network limits where requests come from, not who sends them, so API keys must still be refused");

  // Inbound: a searchService private endpoint, with the private DNS zone linked to its virtual network and attached.
  const name = (o: unknown, i: number, kind: string) => str(o, "name") ?? `${kind}[${i}]`;
  const inbound = endpoints.filter((pe) => strings(pe, "groupIds").includes("searchService"));
  endpoints.forEach((pe, i) => {
    const groupIds = own(pe, "groupIds");
    if (!Array.isArray(groupIds) || groupIds.some((g) => typeof g !== "string")) error("invalid-plan", `${name(pe, i, "privateEndpoints")}: groupIds must be a list of strings`);
    for (const g of strings(pe, "groupIds")) if (g !== "searchService") error("wrong-group-id", `${name(pe, i, "privateEndpoints")} targets "${g}": a search service's private endpoint uses the groupId "searchService"`);
  });
  if (inbound.length === 0) error("no-private-endpoint", 'add a private endpoint with groupId "searchService", so clients in the virtual network can reach the service once public access is off');
  const zone = zones.find((z) => (str(z, "name") ?? "").toLowerCase() === SEARCH_PRIVATE_DNS_ZONE);
  if (!zone) error("dns-zone-missing", `add the private DNS zone ${SEARCH_PRIVATE_DNS_ZONE}, so <service>.search.windows.net resolves to the private IP address`);
  inbound.forEach((pe, i) => {
    const vnet = str(pe, "vnet");
    const peName = name(pe, i, "privateEndpoints");
    if (zone && (vnet === undefined || !strings(zone, "linkedVnets").includes(vnet))) error("dns-zone-not-linked", `link ${SEARCH_PRIVATE_DNS_ZONE} to ${vnet ?? `${peName}'s virtual network`}, or clients in that virtual network resolve the public address`);
    if ((str(pe, "dnsZone") ?? "").toLowerCase() !== SEARCH_PRIVATE_DNS_ZONE) error("dns-zone-not-attached", `attach ${SEARCH_PRIVATE_DNS_ZONE} to ${peName} with a private DNS zone group, so its A record is registered`);
  });

  // Outbound: one approved shared private link per need, the managed identity, and the identity's role on the target.
  const validLinks: { name: string; resourceType: string; resourceId?: string; groupId: string; status?: string }[] = [];
  links.forEach((l, i) => {
    const linkName = name(l, i, "sharedPrivateLinks");
    const resourceType = str(l, "resourceType");
    const resourceId = str(l, "resourceId");
    const groupId = str(l, "groupId");
    if (resourceType === undefined || groupId === undefined || (own(l, "resourceId") !== undefined && resourceId === undefined))
      error("invalid-plan", `${linkName}: resourceType and groupId must be strings (and resourceId, when given)`);
    else validLinks.push({ name: linkName, resourceType, resourceId, groupId, status: str(l, "status") });
  });
  const matches = (l: (typeof validLinks)[number], link: (typeof OUTBOUND_LINKS)[keyof typeof OUTBOUND_LINKS]) => l.resourceType.toLowerCase() === link.resourceType.toLowerCase() && l.groupId === link.groupId;
  // identity: missing means None; otherwise one of the ARM identity types, exactly as written.
  const rawIdentity = own(s, "identity");
  const identityOk = rawIdentity === undefined || (typeof rawIdentity === "string" && (IDENTITY_TYPES as readonly string[]).includes(rawIdentity));
  if (!identityOk) error("invalid-plan", `identity must be one of ${IDENTITY_TYPES.join("; ")}`);
  const identity = identityOk ? (rawIdentity ?? "None") : "None";
  const hasRole = (principal: string, role: string, on: string) => roles.some((r) => own(r, "principal") === principal && own(r, "role") === role && own(r, "on") === on);
  for (const need of needs) {
    const link = OUTBOUND_LINKS[need];
    const spl = validLinks.find((l) => matches(l, link));
    if (!spl) error("no-shared-private-link", `${need} calls go outbound: add a shared private link to ${link.resourceType} with groupId "${link.groupId}" (a private endpoint covers inbound traffic only)`);
    else if (spl.status !== "Approved") error("shared-private-link-not-approved", `${spl.name} is ${spl.status ?? "without a status"}: the owner of the target ${link.target} resource must approve its private endpoint connection before the search service can use it`);
    if (identity === "None") error("no-managed-identity", `${need} calls need the search service's managed identity, not stored keys`);
    if (!hasRole("search", link.role, link.target)) error("missing-role", `the search service's identity needs ${link.role} on the ${link.target} resource: a shared private link opens the network path, a role grants the access`);
  }
  const seen = new Map<string, string>();
  for (const l of validLinks) {
    const target = (l.resourceId ?? l.resourceType).trim().toLowerCase().replace(/\/+$/, "");
    const key = `${target}|${l.groupId}`;
    const first = seen.get(key);
    if (first) error("duplicate-shared-private-link", `${first} and ${l.name} both link to ${l.resourceId ?? l.resourceType} with groupId "${l.groupId}": a search service allows only one shared private link per resource and subresource`);
    else seen.set(key, l.name);
  }
  for (const l of validLinks)
    if (!needs.some((need) => matches(l, OUTBOUND_LINKS[need]))) error("unknown-shared-private-link", `${l.name} uses groupId "${l.groupId}" for ${l.resourceType}, which this plan's outbound calls don't need`);
  const app = str(plan, "appPrincipal");
  if (app === undefined) error("invalid-plan", "appPrincipal must name the app identity that queries the index");
  else if (!hasRole(app, "Search Index Data Reader", "search")) error("missing-role", `${app} needs Search Index Data Reader on the search service: a caller inside the virtual network still needs a role`);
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
