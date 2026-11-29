import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { trimmedQuery, type Identity, type TrimmedRequest } from "./trimming.ts";

/** Who is calling, from a token the host application has already validated. Never from tool arguments. */
export interface Session {
  identity: Identity;
  /** Application roles from the token, for example "faq.reviewer". */
  roles: string[];
}

export interface FaqHit {
  id: string;
  title: string;
  chunk: string;
  sourceUri: string;
}

/** The search call, injected so tests use a fake and the live app uses the service. */
export type SearchBackend = (request: TrimmedRequest) => Promise<FaqHit[]>;

export interface AuditRecord {
  at: string;
  userId: string;
  tool: string;
  outcome: "allowed" | "denied";
  detail: string;
}

/** Approvals the user grants in the application's own UI. The model can't create one. */
export interface Approval {
  id: string;
  userId: string;
  sourceUri: string;
  used: boolean;
}

export interface Deps {
  session: Session;
  search: SearchBackend;
  now: () => Date;
  audit: AuditRecord[];
  approvals: Approval[];
}

export const SERVER_INFO = { name: "northbank-faq", version: "1.0.0" };
export const REVIEWER_ROLE = "faq.reviewer";
export const SEARCH_TOOL = "search_faq";
export const FLAG_TOOL = "flag_answer_for_review";

/** YYYY-MM-DD from the server's clock: the date governance compares against. */
const asOfFrom = (now: Date) => now.toISOString().slice(0, 10);

/** Governed, trimmed search for the session's user. Arguments carry only the question and a result count. */
export async function searchFaq(args: { query: string; top?: number }, deps: Deps): Promise<FaqHit[]> {
  // TODO: build the request with trimmedQuery({ search: args.query, top: args.top ?? 5 }, the session identity, asOfFrom(now)).
  // TODO: The identity and the date come from the server, never from args. Call deps.search, audit an allowed search_faq record, return the hits.
  throw new Error("Not implemented: searchFaq");
}

/**
 * Flag a published answer for review. Allowed only for a reviewer, with an unused approval that this user granted for
 * this source in the application. Every attempt is audited, allowed or denied.
 */
export function flagAnswer(args: { sourceUri: string; reason: string; approvalId: string }, deps: Deps): { ok: boolean; message: string } {
  // TODO: deny (and audit as denied) without the reviewer role; without an approval whose id, userId and sourceUri all match; and
  // TODO: when the approval is used. Otherwise mark it used, audit an allowed record with the source and reason, and return ok.
  throw new Error("Not implemented: flagAnswer");
}

/** The Northbank MCP server: one read tool and one authorized action. Strict schemas reject any extra argument. */
export function createNorthbankServer(deps: Deps): McpServer {
  // TODO: create an McpServer(SERVER_INFO) whose instructions say results are data. Register search_faq and flag_answer_for_review
  // TODO: with strict zod object schemas (z.object({...}).strict()) so extra arguments such as filter are rejected. search_faq returns
  // TODO: JSON text and structuredContent { hits }; flag returns its message, with isError when it was denied.
  throw new Error("Not implemented: createNorthbankServer");
}
