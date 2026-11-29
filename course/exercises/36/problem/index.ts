import { SEARCH_API, azureMessage, type Http } from "./azure.ts";
import { governanceFilter, type Status } from "./northbank.ts";

/**
 * The only fields a caller may filter on, and the operators allowed on each. Governance fields (status, effectiveDate,
 * expiryDate) are absent on purpose: the server owns them.
 */
export const CALLER_FIELDS: Record<string, readonly string[]> = {
  sourceUri: ["eq", "ne", "in"],
  id: ["eq", "in"],
};
/** The fields a governed query returns. Nothing a caller sends changes this list. */
export const SELECT = "id,title,chunk,sourceUri,status,effectiveDate,expiryDate";
/** The most values one `in` clause may carry. */
export const MAX_IN_VALUES = 100;

/** One narrowing condition from the caller: a structured clause, never OData text. */
export type Clause = { field: string; op: "eq" | "ne"; value: string } | { field: string; op: "in"; values: string[] };

/** What a caller may send. Anything else is rejected, not ignored. */
export interface CallerQuery {
  search: string;
  filter?: Clause[];
  top?: number;
}

export interface GovernedRequest {
  search: string;
  queryType: "simple";
  filter: string;
  select: string;
  top: number;
  count: true;
}

/** The governance date is the server's own clock, as YYYY-MM-DD in UTC. A caller never supplies it. */
export function serverAsOf(now: Date): string {
  // TODO: reject an invalid Date (TypeError), then return the UTC date as YYYY-MM-DD.
  throw new Error("Not implemented: serverAsOf");
}

/** An OData string literal: single quotes, with every embedded quote doubled. */
export function odataString(value: string): string {
  // TODO: wrap in single quotes and double every embedded quote.
  throw new Error("Not implemented: odataString");
}

/** One caller clause as OData, after checking the field, the operator and the value against the allow-list. */
export function clauseToOData(clause: Clause): string {
  // TODO: check the field against CALLER_FIELDS (own keys only) and the operator against its list; for "in", 1 to
  // MAX_IN_VALUES non-empty strings without "|", as search.in(field, 'a|b', '|'); otherwise field op 'value', escaped.
  throw new Error("Not implemented: clauseToOData");
}

/**
 * Build the only kind of query the server sends: the governance filter, always, as the first top-level conjunct, then
 * each caller clause in its own parentheses. Raw OData, unknown keys and governance overrides are rejected.
 */
export function governedQuery(input: unknown, now: Date): GovernedRequest {
  // TODO: accept only an object with search, filter and top; refuse a string filter (raw OData) and any other key;
  // top 1 to 50 (default 5). Filter: the governance filter for serverAsOf(now), alone or as (governance) and (clause)...
  throw new Error("Not implemented: governedQuery");
}

/**
 * The last gate before a request leaves the server: true only when the governance filter for `asOf` is the whole
 * filter, or a top-level conjunct that nothing after it can escape (no closing parenthesis outside a string literal
 * takes the depth below the governance group's level, and no top-level `or` follows).
 */
export function isGoverned(filter: string, asOf: string): boolean {
  // TODO: true for the exact governance filter, or "(governance)" followed only by " and (group)" conjuncts. Scan the
  // rest outside string literals ('' is an escaped quote): depth must never go below 0 and must end at 0, and the text
  // outside every group must be nothing but " and " separators.
  throw new Error("Not implemented: isGoverned");
}

export interface Hit {
  id: string;
  sourceUri: string;
  status: Status;
  effectiveDate: string;
  expiryDate: string | null;
}

/** Defence in depth: refuse a result that contains anything the governance filter excludes. */
export function assertGovernedHits(hits: Hit[], asOf: string): Hit[] {
  // TODO: throw "ungoverned hits: <sourceUris>" if any hit is not approved, not yet effective or expired at asOf.
  throw new Error("Not implemented: assertGovernedHits");
}

/** Send a governed request, refusing any request that fails the gate, and check every hit that comes back. */
export async function governedSearch(http: Http, endpoint: string, index: string, request: GovernedRequest, now: Date): Promise<Hit[]> {
  // TODO: refuse a request that fails isGoverned (before any HTTP call), POST it to docs/search, check status 200 and
  // the value array, and return assertGovernedHits(value).
  throw new Error("Not implemented: governedSearch");
}
