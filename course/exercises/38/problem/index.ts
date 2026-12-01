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
  // TODO: reject unknown needs; load or elevated-read → Search Index Data Contributor, else query → Search Index Data Reader;
  // TODO: manage-objects → Search Service Contributor, else view-definitions → Reader.
  throw new Error("Not implemented: minimalRoles");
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
  // TODO: service: keys-enabled (disableLocalAuth not true), auth-options-conflict, no-managed-identity (outbound calls, no identity),
  // TODO: public-network (info unless Disabled). Per principal: duplicate-principal, api-key-used, missing-role (need not granted),
  // TODO: excess-role (not in minimalRoles; error if the role can read keys or assign roles, else warning), broad-scope (resource group or subscription).
  throw new Error("Not implemented: validateAccessPlan");
}

/** Problems with the headers of one data-plane request, as the service would treat them. */
export function requestAuthProblems(headers: Record<string, string>): string[] {
  // TODO: header names are case-insensitive: flag an api-key header, a key together with a Bearer token, and a missing Bearer token.
  throw new Error("Not implemented: requestAuthProblems");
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
  // TODO: one error Finding per problem, each with a plain reason, using these rules:
  // TODO:   read every field of the plan, its lists and their elements as own properties (Object.hasOwn), checking types with
  // TODO:   typeof (never toString). A missing list is empty; a non-array list, a non-object element, or a wrong-typed field
  // TODO:   (resourceType or groupId not a string, hostingMode not a string, no appPrincipal...) → invalid-plan; never throw.
  // TODO:   outbound present but not an object, or a flag that isn't a boolean → invalid-plan, and treat those calls as needed;
  // TODO:   identity not one of IDENTITY_TYPES (exact) → invalid-plan. Wrap everything in try/catch: an exception becomes the
  // TODO:   single finding { rule: "invalid-plan", message: "plan could not be read: <error message>" }.
  // TODO:   tier (sku trimmed and lower-cased): not a string → unknown-tier; free → tier-too-low; serverless → tier-too-low
  // TODO:   only with an outbound need or shared private link (it supports inbound private endpoints); not in PRIVATE_TIERS →
  // TODO:   unknown-tier; highDensity on a tier other than standard3 → invalid-hosting-mode; standard3 + highDensity with
  // TODO:   an outbound need or shared private link → tier-too-low (S3 HD has no outbound shared private links).
  // TODO:   public-network (publicNetworkAccess not the string "Disabled", trimmed, case-insensitive), keys-enabled
  // TODO:   (disableLocalAuth not true); wrong-group-id (any private endpoint groupId other than "searchService"),
  // TODO:   no-private-endpoint (none with "searchService"); dns-zone-missing (no SEARCH_PRIVATE_DNS_ZONE), and for each
  // TODO:   searchService endpoint dns-zone-not-linked (zone not linked to its vnet) and dns-zone-not-attached (its dnsZone);
  // TODO:   for each outbound need in OUTBOUND_LINKS: no-shared-private-link (none with that resourceType and groupId),
  // TODO:   shared-private-link-not-approved (status not Approved: the target's owner approves it), no-managed-identity,
  // TODO:   missing-role (principal "search" lacks the link's role on its target); duplicate-shared-private-link (two links
  // TODO:   with the same resourceId, lower-cased without a trailing slash, or resourceType when no id, and groupId); unknown-shared-private-link (a link no
  // TODO:   outbound need asks for); missing-role (appPrincipal lacks Search Index Data Reader on "search").
  throw new Error("Not implemented: privatePlanProblems");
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
