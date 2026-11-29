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
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new TypeError("now must be a valid Date");
  return now.toISOString().slice(0, 10);
}

/** An OData string literal: single quotes, with every embedded quote doubled. */
export function odataString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/** One caller clause as OData, after checking the field, the operator and the value against the allow-list. */
export function clauseToOData(clause: Clause): string {
  if (typeof clause !== "object" || clause === null) throw new TypeError("a filter clause must be an object");
  const ops = Object.hasOwn(CALLER_FIELDS, clause.field) ? CALLER_FIELDS[clause.field] : undefined;
  if (!ops) throw new Error(`field ${String(clause.field)} cannot be filtered by the caller`);
  if (!ops.includes(clause.op)) throw new Error(`operator ${String(clause.op)} is not allowed on ${clause.field}`);
  if (clause.op === "in") {
    const values = clause.values;
    if (!Array.isArray(values) || values.length === 0) throw new Error("an in clause needs at least one value");
    if (values.length > MAX_IN_VALUES) throw new RangeError(`an in clause takes at most ${MAX_IN_VALUES} values`);
    for (const value of values) {
      if (typeof value !== "string" || value === "") throw new TypeError("in values must be non-empty strings");
      if (value.includes("|")) throw new Error("in values cannot contain the | delimiter");
    }
    return `search.in(${clause.field}, ${odataString(values.join("|"))}, '|')`;
  }
  if (typeof clause.value !== "string") throw new TypeError(`${clause.field} takes a string value`);
  return `${clause.field} ${clause.op} ${odataString(clause.value)}`;
}

/**
 * Build the only kind of query the server sends: the governance filter, always, as the first top-level conjunct, then
 * each caller clause in its own parentheses. Raw OData, unknown keys and governance overrides are rejected.
 */
export function governedQuery(input: unknown, now: Date): GovernedRequest {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new TypeError("the query must be an object");
  const query = input as Record<string, unknown>;
  for (const key of Object.keys(query)) if (!["search", "filter", "top"].includes(key)) throw new Error(`unknown query option: ${key}`);
  if (typeof query.search !== "string" || query.search.trim() === "") throw new Error("search text is required");
  if (typeof query.filter === "string") throw new Error("raw OData filters are not accepted: send structured clauses");
  if (query.filter !== undefined && !Array.isArray(query.filter)) throw new TypeError("filter must be a list of clauses");
  const top = query.top ?? 5;
  if (typeof top !== "number" || !Number.isInteger(top) || top < 1 || top > 50) throw new RangeError("top must be an integer from 1 to 50");
  const clauses = ((query.filter as Clause[] | undefined) ?? []).map(clauseToOData);
  const governance = governanceFilter(serverAsOf(now));
  const filter = clauses.length === 0 ? governance : [`(${governance})`, ...clauses.map((c) => `(${c})`)].join(" and ");
  return { search: query.search, queryType: "simple", filter, select: SELECT, top, count: true };
}

/**
 * The last gate before a request leaves the server: true only when the governance filter for `asOf` is the whole
 * filter, or a top-level conjunct that nothing after it can escape (no closing parenthesis outside a string literal
 * takes the depth below the governance group's level, and no top-level `or` follows).
 */
export function isGoverned(filter: string, asOf: string): boolean {
  const governance = governanceFilter(asOf);
  if (filter === governance) return true;
  const head = `(${governance})`;
  if (!filter.startsWith(head)) return false;
  const rest = filter.slice(head.length);
  if (rest === "") return true;
  let depth = 0;
  let inString = false;
  let top = "";
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    if (inString) {
      if (ch === "'" && rest[i + 1] === "'") i++;
      else if (ch === "'") inString = false;
      continue;
    }
    if (ch === "'") {
      inString = true;
      if (depth === 0) top += ch; // a literal outside any group is never a valid conjunct
    } else if (ch === "(") depth++;
    else if (ch === ")") {
      if (--depth < 0) return false;
    } else if (depth === 0) top += ch;
  }
  if (inString || depth !== 0) return false;
  // Outside every parenthesised group only "and" may join the conjuncts.
  return /^(\s+and\s+)+$/.test(top);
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
  const at = `${asOf}T00:00:00Z`;
  const bad = hits.filter((h) => h.status !== "approved" || h.effectiveDate.slice(0, 20) > at || (h.expiryDate !== null && h.expiryDate.slice(0, 20) < at));
  if (bad.length) throw new Error(`ungoverned hits: ${bad.map((h) => h.sourceUri).join(", ")}`);
  return hits;
}

/** Send a governed request, refusing any request that fails the gate, and check every hit that comes back. */
export async function governedSearch(http: Http, endpoint: string, index: string, request: GovernedRequest, now: Date): Promise<Hit[]> {
  const asOf = serverAsOf(now);
  if (!isGoverned(request.filter, asOf)) throw new Error("refusing an ungoverned request");
  const response = await http({ method: "POST", url: `${endpoint}/indexes/${index}/docs/search?api-version=${SEARCH_API}`, body: request, audience: "search" });
  if (response.status !== 200) throw new Error(`search failed: ${response.status} ${azureMessage(response)}`.trim());
  if (!Array.isArray(response.body?.value)) throw new Error("search response has no value array");
  return assertGovernedHits(response.body.value as Hit[], asOf);
}
