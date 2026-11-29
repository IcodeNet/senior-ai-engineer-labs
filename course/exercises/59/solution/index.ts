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
  checkName(name, "knowledge source");
  if (fields.length === 0) throw new Error("list the fields citations may carry");
  for (const field of fields) if (/vector|embedding/i.test(field)) throw new Error(`${field} looks like a vector field; keep vectors out of citations`);
  return {
    name,
    kind: "searchIndex",
    searchIndexParameters: { searchIndexName: index, semanticConfigurationName: semanticConfiguration, sourceDataFields: fields.map((f) => ({ name: f })) },
  };
}

/**
 * A knowledge base for the stable contract: membership entries carry only a name; minimal effort and extractive output
 * need no model; planning (low, medium) and answer synthesis need one. Preview-only "auto" is refused.
 */
export function knowledgeBase(name: string, sources: string[], options: { effort: string; outputMode: OutputMode; models?: unknown[] }): KnowledgeBase {
  checkName(name, "knowledge base");
  if (sources.length === 0) throw new Error("a knowledge base needs at least one knowledge source");
  if (!["minimal", "low", "medium"].includes(options.effort)) throw new Error(`effort ${options.effort} is not in ${GA_API}`);
  const needsModel = options.effort !== "minimal" || options.outputMode === "answerSynthesis";
  const hasModel = (options.models?.length ?? 0) > 0;
  if (needsModel && !hasModel) throw new Error(`${options.effort} effort with ${options.outputMode} needs a model on the knowledge base`);
  return {
    name,
    knowledgeSources: [...new Set(sources)].map((s) => ({ name: s })),
    retrievalReasoningEffort: { kind: options.effort as Effort },
    outputMode: options.outputMode,
    ...(hasModel ? { models: options.models } : {}),
  };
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
  checkName(kb, "knowledge base");
  const question = input.question.trim();
  if (question.length < 2) throw new Error("a question is required");
  const runtime = input.maxRuntimeInSeconds ?? 30;
  const tokens = input.maxOutputSizeInTokens ?? 5000;
  const documents = input.maxOutputDocuments ?? 5;
  inRange(runtime, 10, 600, "maxRuntimeInSeconds");
  inRange(tokens, 5000, 1_000_000, "maxOutputSizeInTokens");
  inRange(documents, 1, 200, "maxOutputDocuments");
  if (input.permissionProtected && !input.userToken) throw new Error("permission-protected sources need the user's token; refusing to retrieve without it");
  const headers: Record<string, string> = { "Content-Type": "application/json", Authorization: `Bearer ${input.serviceToken}` };
  if (input.userToken) headers["x-ms-query-source-authorization"] = input.userToken;
  // Minimal effort rejects messages; one semantic intent carries the question.
  const query = input.effort === "minimal" ? { intents: [{ type: "semantic", search: question }] } : { messages: [{ role: "user", content: [{ type: "text", text: question }] }] };
  return {
    method: "POST",
    path: `/knowledgebases('${kb}')/retrieve?api-version=${GA_API}`,
    headers,
    body: {
      ...query,
      retrievalReasoningEffort: { kind: input.effort },
      outputMode: input.outputMode,
      includeActivity: true,
      maxRuntimeInSeconds: runtime,
      maxOutputDocuments: documents,
      maxOutputSizeInTokens: tokens,
      knowledgeSourceParams: [
        {
          knowledgeSourceName: input.knowledgeSource,
          kind: "searchIndex",
          filterAddOn: governanceFilter(now.toISOString().slice(0, 10)),
          includeReferences: true,
          includeReferenceSourceData: true,
          failOnError: true,
        },
      ],
    },
  };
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
  checkName(kb, "knowledge base");
  const base = endpoint.replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9-]+\.search\.windows\.net$/.test(base)) throw new Error(`not a search endpoint: ${endpoint}`);
  return {
    type: "mcp",
    server_label: "northbank-kb",
    server_url: `${base}/knowledgebases/${kb}/mcp?api-version=${MCP_API}`,
    allowed_tools: [MCP_TOOL],
    require_approval: "never",
    headers: { "x-ms-query-source-authorization": userTokenPlaceholder },
    preview: MCP_API.endsWith("-preview"),
  };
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
  if (status !== 200 && status !== 206) throw new Error(`retrieve failed with ${status}: ${body?.error?.message ?? "no message"}`);
  const text = body?.response?.[0]?.content?.[0]?.text;
  if (typeof text !== "string") throw new TypeError("response[0].content[0].text is missing");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new TypeError("extractive output must be a JSON-encoded array");
  }
  if (!Array.isArray(raw)) throw new TypeError("extractive output must be a JSON-encoded array");
  const chunks = raw.map((c: any) => ({ refId: String(c.ref_id), ...(typeof c.title === "string" ? { title: c.title } : {}), content: String(c.content ?? "") }));
  const references = (Array.isArray(body.references) ? body.references : []).map((r: any) => ({ id: String(r.id), ...(typeof r.sourceData?.sourceUri === "string" ? { sourceUri: r.sourceData.sourceUri } : {}) }));
  const warnings = (Array.isArray(body.activity) ? body.activity : []).flatMap((a: any) => [a.warning, a.error?.message].filter((w): w is string => typeof w === "string"));
  return { status: status === 206 ? "partial" : "complete", chunks, references, warnings };
}
