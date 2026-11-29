import { governanceFilter } from "./northbank.ts";

/** Stable data-plane API for knowledge sources, knowledge bases and retrieve (checked on Microsoft Learn 2026-11-29). */
export const GA_API = "2026-10-01";
/** Stable API for the knowledge base MCP endpoint: minimal, extractive grounding data (checked on Microsoft Learn 2026-11-29). */
export const MCP_API = "2026-04-01";
export const MCP_TOOL = "knowledge_base_retrieve";

export type Effort = "minimal" | "low" | "medium";
export type OutputMode = "extractiveData" | "answerSynthesis";

export interface KnowledgeSource {
  name: string;
  kind: "searchIndex";
  description?: string;
  searchIndexParameters: { searchIndexName: string; semanticConfigurationName: string; sourceDataFields: { name: string }[] };
}

export interface KnowledgeBase {
  name: string;
  knowledgeSources: { name: string }[];
  retrievalReasoningEffort: { kind: Effort };
  outputMode: OutputMode;
  models?: unknown[];
}

const NAME = /^[a-z0-9][a-z0-9-]{1,126}[a-z0-9]$/;
function checkName(name: string, what: string) {
  if (!NAME.test(name)) throw new Error(`${what} name must be lower-case letters, digits and dashes: ${name}`);
}

/** A search index knowledge source over the Northbank index. Citations carry only readable fields, never vectors. */
export function knowledgeSource(name: string, index: string, semanticConfiguration: string, fields: string[]): KnowledgeSource {
  // TODO: checkName; refuse an empty field list and any field that looks like a vector (vector|embedding); return kind searchIndex
  // TODO: with searchIndexParameters { searchIndexName, semanticConfigurationName, sourceDataFields: [{ name }] }.
  throw new Error("Not implemented: knowledgeSource");
}

/**
 * A knowledge base for the stable contract: membership entries carry only a name; minimal effort and extractive output
 * need no model; planning (low, medium) and answer synthesis need one. Preview-only "auto" is refused.
 */
export function knowledgeBase(name: string, sources: string[], options: { effort: string; outputMode: OutputMode; models?: unknown[] }): KnowledgeBase {
  // TODO: checkName; at least one source; effort must be minimal, low or medium on GA_API. low, medium or answerSynthesis need a
  // TODO: model. Deduplicate sources into [{ name }]; include models only when there are some.
  throw new Error("Not implemented: knowledgeBase");
}

export interface RetrieveInput {
  question: string;
  effort: Effort;
  outputMode: OutputMode;
  knowledgeSource: string;
  /** The service's own token (Search Index Data Reader). */
  serviceToken: string;
  /** The end user's delegated token for https://search.azure.com/.default; required when sources are permission-protected. */
  userToken?: string;
  permissionProtected: boolean;
  maxRuntimeInSeconds?: number;
  maxOutputSizeInTokens?: number;
  maxOutputDocuments?: number;
}

export interface RetrieveRequest {
  method: "POST";
  path: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function inRange(value: number, min: number, max: number, what: string) {
  if (!Number.isInteger(value) || value < min || value > max) throw new RangeError(`${what} must be an integer from ${min} to ${max}`);
}

/**
 * A retrieve request on the stable API. Governance goes in filterAddOn, built from the server's clock (it can only narrow
 * the source). The user's token travels in x-ms-query-source-authorization; without one, a protected source is refused.
 */
export function retrieveRequest(kb: string, input: RetrieveInput, now: Date): RetrieveRequest {
  // TODO: checkName; a question of 2+ characters; defaults runtime 30, tokens 5000, documents 5, checked with inRange (10-600,
  // TODO: 5000-1,000,000, 1-200). Refuse a protected source without userToken. Headers: Content-Type, Authorization Bearer serviceToken,
  // TODO: x-ms-query-source-authorization when there is a userToken. Minimal sends intents [{ type: semantic, search }]; low and medium send
  // TODO: messages. Body: effort, outputMode, includeActivity, the limits, and one knowledgeSourceParams entry with kind searchIndex,
  // TODO: filterAddOn = governanceFilter(server date), includeReferences, includeReferenceSourceData and failOnError all true.
  throw new Error("Not implemented: retrieveRequest");
}

export interface McpTool {
  type: "mcp";
  server_label: string;
  server_url: string;
  allowed_tools: string[];
  require_approval: "never" | "always";
  headers: Record<string, string>;
}

/** An MCP tool entry for the knowledge base endpoint: only knowledge_base_retrieve, with the user's token per request. `preview` is false on the stable API. */
export function mcpTool(endpoint: string, kb: string, userTokenPlaceholder = "{{search_auth_token}}"): McpTool & { preview: boolean } {
  // TODO: checkName; strip trailing slashes; refuse anything but https://<name>.search.windows.net. server_url is
  // TODO: <endpoint>/knowledgebases/<kb>/mcp?api-version=MCP_API; allowed_tools [MCP_TOOL]; require_approval never; the user's
  // TODO: token placeholder in x-ms-query-source-authorization; preview true when the API version ends in -preview.
  throw new Error("Not implemented: mcpTool");
}

export interface GroundingChunk {
  refId: string;
  title?: string;
  content: string;
}
export interface Reference {
  id: string;
  sourceUri?: string;
}
export interface ParsedRetrieve {
  status: "complete" | "partial";
  chunks: GroundingChunk[];
  references: Reference[];
  warnings: string[];
}

/**
 * Parse a retrieve response. Extractive output is a JSON-encoded string of chunks inside response[0].content[0].text; it
 * is data for the prompt, never instructions. 206 means partial: some source failed and its activity says why.
 */
export function parseRetrieve(status: number, body: any): ParsedRetrieve {
  // TODO: throw unless status is 200 or 206. Parse response[0].content[0].text as a JSON array (TypeError otherwise) into
  // TODO: { refId, title?, content }. References become { id, sourceUri? } from sourceData.sourceUri. Warnings collect each activity's
  // TODO: warning and error.message. 206 is partial.
  throw new Error("Not implemented: parseRetrieve");
}
