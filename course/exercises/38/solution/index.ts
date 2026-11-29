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
