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
  // TODO: require an object with a non-empty oid; throw GroupsOverageError when hasgroups is true or _claim_names has groups;
  // TODO: read groups (default []), each matching GROUP_ID, deduplicated.
  throw new Error("Not implemented: identityFromClaims");
}

/** The trimming clause: any of the document's groups is one of the user's groups or the public group. */
export function trimmingFilter(identity: Identity): string {
  // TODO: PUBLIC_GROUP plus the user's groups, deduplicated; more than MAX_GROUPS user groups is a RangeError (fail closed);
  // TODO: return groupIds/any(g: search.in(g, 'public|…', '|')).
  throw new Error("Not implemented: trimmingFilter");
}

export interface TrimmedRequest {
  search: string;
  filter: string;
  select: string;
  top: number;
}

/** A governed and trimmed request. The identity is the server's; any identity data in the request body is refused. */
export function trimmedQuery(input: unknown, identity: Identity, asOf: string): TrimmedRequest {
  // TODO: only search and top are accepted; groups, groupIds, userId or oid in the body is refused (identity comes from the token);
  // TODO: filter = (governance) and (trimming), select id,title,chunk,sourceUri,status, top 1 to 50 (default 5).
  throw new Error("Not implemented: trimmedQuery");
}

/** A local model of what the filter lets through: governed at asOf and sharing a group with the identity. */
export function visibleSources(identity: Identity, asOf: string, docs: AclDocument[] = aclDocuments()): string[] {
  // TODO: the sourceUris of docs that are approved and in date at asOf and share a group with the identity (public included).
  throw new Error("Not implemented: visibleSources");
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
  // TODO: permissionFilterOption must be enabled when any field has a permissionFilter; at most one field per kind;
  // TODO: userIds and groupIds are Collection(Edm.String), rbacScope is Edm.String, and every permission field is filterable.
  throw new Error("Not implemented: validatePermissionIndex");
}

/** A document's ACL fields must each hold at most 1,000 values. */
export function validateAclValues(doc: Record<string, unknown>, index: PermissionIndex): string[] {
  // TODO: one problem per userIds or groupIds field whose value holds more than MAX_ACL_VALUES entries.
  throw new Error("Not implemented: validateAclValues");
}

/**
 * Headers for a native permission-filtered query: the app's own token goes in Authorization (added by the transport),
 * the signed-in user's token here. Without a user token, fail closed: never retry without it or with elevated read.
 */
export function nativeQueryHeaders(userToken: string | undefined): Record<string, string> {
  // TODO: refuse a missing or blank token; otherwise return the x-ms-query-source-authorization header only.
  throw new Error("Not implemented: nativeQueryHeaders");
}
