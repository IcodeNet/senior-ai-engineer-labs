// Module 6's governed and trimmed query builder (step 37). You do not need to change this file.
import { NORTHBANK, governanceFilter, toSearchDocuments, type FaqSource, type Field, type IndexDefinition, type SearchDocument } from "./northbank.ts";

/** Every identity is in this group; answers for all customers carry it. */
export const PUBLIC_GROUP = "public";
/** A Microsoft Entra JWT carries at most 200 group ids; beyond that it carries an overage claim instead. */
export const MAX_GROUPS = 200;
/** Group ids are opaque identifiers (Entra object ids are GUIDs): no quotes, spaces, commas or delimiters. */
export const GROUP_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
/** The most values the native ACL fields (userIds, groupIds) can hold per document. */
export const MAX_ACL_VALUES = 1000;

/** The security field: filterable so queries can trim on it, not retrievable so results never reveal who can see what. */
export const GROUP_FIELD: Field = { name: "groupIds", type: "Collection(Edm.String)", searchable: false, filterable: true, retrievable: false, sortable: false, facetable: false };

export function withGroupIds(index: IndexDefinition): IndexDefinition {
  return { ...index, fields: [...index.fields.filter((f) => f.name !== GROUP_FIELD.name), { ...GROUP_FIELD }] };
}

/** A staff-only answer: approved and in date, but only the fraud team may see it. */
export const FRAUD_PLAYBOOK: FaqSource = {
  sourceUri: "https://support.northbank.example/staff/card-fraud-escalation",
  title: "Card fraud escalation (staff)",
  chunks: ["Staff only: escalate confirmed card fraud over 5,000 pounds to the fraud desk within one hour, then freeze linked accounts."],
  status: "approved",
  effectiveDate: "2026-01-01",
};
/** Who may see each source. Everything not listed is for every customer. */
export const ACL: Record<string, string[]> = {
  [FRAUD_PLAYBOOK.sourceUri]: ["grp-fraud-team"],
  "https://support.northbank.example/faq/mortgage-overpayments": ["grp-mortgage-customers"],
};
export type AclDocument = SearchDocument & { groupIds: string[] };

/** The corpus plus the staff answer, each chunk stamped with its source's groups at load time. */
export function aclDocuments(): AclDocument[] {
  return [...NORTHBANK, FRAUD_PLAYBOOK].flatMap((source) =>
    toSearchDocuments(source).map((doc) => ({ ...doc, groupIds: ACL[source.sourceUri] ?? [PUBLIC_GROUP] })),
  );
}

export interface Identity {
  userId: string;
  groups: string[];
}

export class GroupsOverageError extends Error {}

/**
 * The identity from an access token the server has already validated (signature, issuer, audience, expiry). Groups come
 * from the token's groups claim only. An overage claim means the token has no list: resolve groups from Microsoft Graph.
 */
export function identityFromClaims(claims: unknown): Identity {
  if (typeof claims !== "object" || claims === null) throw new TypeError("claims must be an object");
  const c = claims as Record<string, unknown>;
  if (typeof c.oid !== "string" || c.oid === "") throw new Error("the token has no oid claim");
  const names = c._claim_names as Record<string, unknown> | undefined;
  if (c.hasgroups === true || (names && typeof names === "object" && "groups" in names))
    throw new GroupsOverageError("groups overage: resolve the user's groups from Microsoft Graph");
  const groups = c.groups ?? [];
  if (!Array.isArray(groups)) throw new TypeError("the groups claim must be a list");
  for (const g of groups) if (typeof g !== "string" || !GROUP_ID.test(g)) throw new Error(`invalid group id in token: ${String(g)}`);
  return { userId: c.oid, groups: [...new Set(groups as string[])] };
}

/** The trimming clause: any of the document's groups is one of the user's groups or the public group. */
export function trimmingFilter(identity: Identity): string {
  const groups = [...new Set([PUBLIC_GROUP, ...identity.groups])];
  if (groups.length > MAX_GROUPS + 1) throw new RangeError(`more than ${MAX_GROUPS} groups: resolve membership on the server and fail closed`);
  for (const g of groups) if (!GROUP_ID.test(g)) throw new Error(`invalid group id: ${g}`);
  return `groupIds/any(g: search.in(g, '${groups.join("|")}', '|'))`;
}

export interface TrimmedRequest {
  search: string;
  filter: string;
  select: string;
  top: number;
}

/** A governed and trimmed request. The identity is the server's; any identity data in the request body is refused. */
export function trimmedQuery(input: unknown, identity: Identity, asOf: string): TrimmedRequest {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new TypeError("the query must be an object");
  const query = input as Record<string, unknown>;
  for (const key of Object.keys(query)) {
    if (["groups", "groupIds", "userId", "oid"].includes(key)) throw new Error(`${key} is not accepted: identity comes from the validated token`);
    if (key !== "search" && key !== "top") throw new Error(`unknown query option: ${key}`);
  }
  if (typeof query.search !== "string" || query.search.trim() === "") throw new Error("search text is required");
  const top = query.top ?? 5;
  if (typeof top !== "number" || !Number.isInteger(top) || top < 1 || top > 50) throw new RangeError("top must be an integer from 1 to 50");
  return { search: query.search, filter: `(${governanceFilter(asOf)}) and (${trimmingFilter(identity)})`, select: "id,title,chunk,sourceUri,status", top };
}

/** A local model of what the filter lets through: governed at asOf and sharing a group with the identity. */
export function visibleSources(identity: Identity, asOf: string, docs: AclDocument[] = aclDocuments()): string[] {
  const at = `${asOf}T00:00:00Z`;
  const mine = new Set([PUBLIC_GROUP, ...identity.groups]);
  const ok = docs.filter((d) => d.status === "approved" && d.effectiveDate <= at && (d.expiryDate === null || d.expiryDate >= at) && d.groupIds.some((g) => mine.has(g)));
  return [...new Set(ok.map((d) => d.sourceUri))];
}

// Native document-level permissions: the service stores ACLs and trims at query time from the user's own token.

export type PermissionFilter = "userIds" | "groupIds" | "rbacScope";
export type PermissionField = Field & { permissionFilter?: PermissionFilter };
export type PermissionIndex = Omit<IndexDefinition, "fields"> & { fields: PermissionField[]; permissionFilterOption?: "enabled" | "disabled" };

/** The Northbank index with native permission fields: one userIds and one groupIds field, and filtering enabled. */
export function permissionIndex(index: IndexDefinition): PermissionIndex {
  const acl = (name: string, permissionFilter: PermissionFilter): PermissionField => ({ name, type: "Collection(Edm.String)", filterable: true, retrievable: false, permissionFilter });
  return { ...index, fields: [...index.fields, acl("UserIds", "userIds"), acl("GroupIds", "groupIds")], permissionFilterOption: "enabled" };
}

/** The rules Azure applies to permission fields. */
export function validatePermissionIndex(index: PermissionIndex): string[] {
  const problems: string[] = [];
  const fields = index.fields.filter((f) => f.permissionFilter);
  if (fields.length && index.permissionFilterOption !== "enabled") problems.push("permissionFilterOption must be enabled");
  for (const kind of ["userIds", "groupIds", "rbacScope"] as const) {
    const of = fields.filter((f) => f.permissionFilter === kind);
    if (of.length > 1) problems.push(`only one ${kind} field is allowed`);
    for (const f of of) {
      const type = kind === "rbacScope" ? "Edm.String" : "Collection(Edm.String)";
      if (f.type !== type) problems.push(`${f.name} must be ${type}`);
      if (f.filterable !== true) problems.push(`${f.name} must be filterable`);
    }
  }
  return problems;
}

/** A document's ACL fields must each hold at most 1,000 values. */
export function validateAclValues(doc: Record<string, unknown>, index: PermissionIndex): string[] {
  return index.fields
    .filter((f) => (f.permissionFilter === "userIds" || f.permissionFilter === "groupIds") && Array.isArray(doc[f.name]) && (doc[f.name] as unknown[]).length > MAX_ACL_VALUES)
    .map((f) => `${f.name} holds more than ${MAX_ACL_VALUES} values`);
}

/**
 * Headers for a native permission-filtered query: the app's own token goes in Authorization (added by the transport),
 * the signed-in user's token here. Without a user token, fail closed: never retry without it or with elevated read.
 */
export function nativeQueryHeaders(userToken: string | undefined): Record<string, string> {
  if (typeof userToken !== "string" || userToken.trim() === "") throw new Error("a delegated user token is required: refusing to query without it");
  return { "x-ms-query-source-authorization": userToken };
}
