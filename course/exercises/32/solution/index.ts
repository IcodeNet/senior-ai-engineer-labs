import { SEARCH_API, azureMessage, type Http } from "./azure.ts";
import { governanceFilter, type IndexDefinition } from "./northbank.ts";

export interface FieldRef {
  fieldName: string;
}
export interface SemanticConfiguration {
  name: string;
  prioritizedFields: {
    titleField?: FieldRef;
    prioritizedContentFields?: FieldRef[];
    prioritizedKeywordsFields?: FieldRef[];
  };
}
export interface SemanticSettings {
  defaultConfiguration?: string;
  configurations: SemanticConfiguration[];
}
export type SemanticIndex = IndexDefinition & { semantic?: SemanticSettings };
export interface Problem {
  path: string;
  message: string;
}

export const SEMANTIC_CONFIG = "northbank-semantic";
/** Only the top 50 results of the initial BM25 or RRF ranking go to the semantic ranker. */
export const RERANK_WINDOW = 50;
export const MAX_CONFIGURATIONS = 100;
export const MAX_ANSWERS = 10;
const TEXT_TYPES = ["Edm.String", "Collection(Edm.String)"];

/** The Northbank semantic configuration: the FAQ title as the title field, the chunk as the only content field. */
export function northbankSemanticConfiguration(): SemanticConfiguration {
  return {
    name: SEMANTIC_CONFIG,
    prioritizedFields: { titleField: { fieldName: "title" }, prioritizedContentFields: [{ fieldName: "chunk" }], prioritizedKeywordsFields: [] },
  };
}

/**
 * Add (or replace) the Northbank semantic configuration on an index definition read from the service, and make it the
 * default. Everything else is kept, so a PUT of the result is an in-place update; `@odata` metadata from a GET is dropped.
 */
export function withSemantic<T extends IndexDefinition>(index: T): T & { semantic: SemanticSettings } {
  const copy = Object.fromEntries(Object.entries(structuredClone(index)).filter(([key]) => !key.startsWith("@odata"))) as T & { semantic?: SemanticSettings };
  const others = (copy.semantic?.configurations ?? []).filter((c) => c.name !== SEMANTIC_CONFIG);
  return { ...copy, semantic: { defaultConfiguration: SEMANTIC_CONFIG, configurations: [...others, northbankSemanticConfiguration()] } };
}

/** The checks the service applies to a semantic section: names, the default, and searchable, retrievable text fields. */
export function validateSemantic(index: SemanticIndex): Problem[] {
  const problems: Problem[] = [];
  const configurations = index.semantic?.configurations ?? [];
  if (configurations.length > MAX_CONFIGURATIONS) problems.push({ path: "semantic.configurations", message: `at most ${MAX_CONFIGURATIONS} semantic configurations, got ${configurations.length}` });
  const names = new Set<string>();
  for (const c of configurations) {
    const at = `semantic.configurations.${c.name}`;
    if (names.has(c.name)) problems.push({ path: at, message: `duplicate semantic configuration ${c.name}` });
    names.add(c.name);
    const p = c.prioritizedFields ?? {};
    const refs = [...(p.titleField ? [p.titleField] : []), ...(p.prioritizedContentFields ?? []), ...(p.prioritizedKeywordsFields ?? [])];
    if (refs.length === 0) problems.push({ path: at, message: `${c.name} needs a title, content or keywords field` });
    for (const { fieldName } of refs) {
      const field = index.fields.find((f) => f.name === fieldName);
      if (!field) problems.push({ path: at, message: `${c.name} uses unknown field ${fieldName}` });
      else if (!TEXT_TYPES.includes(field.type)) problems.push({ path: at, message: `${fieldName} is ${field.type}; semantic fields must be text` });
      else if (field.searchable !== true || field.retrievable === false) problems.push({ path: at, message: `${fieldName} must be searchable and retrievable` });
    }
  }
  const def = index.semantic?.defaultConfiguration;
  if (def !== undefined && !names.has(def)) problems.push({ path: "semantic.defaultConfiguration", message: `default configuration ${def} does not exist` });
  return problems;
}

export interface SemanticRequest {
  search: string;
  queryType: "semantic";
  semanticConfiguration: string;
  captions?: string;
  answers?: string;
  vectorQueries?: { kind: "vector"; vector: number[]; fields: string; k: number }[];
  filter: string;
  select: string;
  top: number;
}

/**
 * A governed semantic request: BM25 (or hybrid, with a vector) finds the candidates, then the semantic ranker reranks the
 * top 50. With a vector, k is 50 so the reranker gets a full window. Captions and answers are optional.
 */
export function semanticRequest(question: string, asOf: string, options: { captions?: boolean; answers?: number; vector?: number[]; top?: number } = {}): SemanticRequest {
  const { captions = true, answers = 0, vector, top = 10 } = options;
  const search = question.trim();
  if (search === "" || search === "*") throw new RangeError("semantic ranking needs search text: an empty or * query is not reranked");
  if (!Number.isInteger(answers) || answers < 0 || answers > MAX_ANSWERS) throw new RangeError(`answers must be 0–${MAX_ANSWERS}, got ${answers}`);
  if (!Number.isInteger(top) || top < 1 || top > RERANK_WINDOW) throw new RangeError(`top must be 1–${RERANK_WINDOW}, got ${top}`);
  if (vector && vector.length === 0) throw new RangeError("the query vector is empty");
  return {
    search,
    queryType: "semantic",
    semanticConfiguration: SEMANTIC_CONFIG,
    ...(captions ? { captions: "extractive|highlight-false" } : {}),
    ...(answers > 0 ? { answers: `extractive|count-${answers}` } : {}),
    ...(vector ? { vectorQueries: [{ kind: "vector" as const, vector, fields: "contentVector", k: RERANK_WINDOW }] } : {}),
    filter: governanceFilter(asOf),
    select: "id,title,chunk,sourceUri,status",
    top,
  };
}

export interface Reranked {
  id: string;
  rerankerScore: number;
  initialRank: number;
}

/**
 * A model of the reranking stage. Only the first `window` candidates are reranked, by reranker score (0–4) and then by
 * their initial rank. Nothing outside the candidate list can appear: reranking reorders, it never retrieves.
 */
export function rerank(candidates: string[], scores: Record<string, number>, window = RERANK_WINDOW): Reranked[] {
  if (!Number.isInteger(window) || window < 1) throw new RangeError(`window must be a positive integer, got ${window}`);
  return candidates.slice(0, window).map((id, i) => {
    const s = scores[id];
    if (typeof s !== "number" || !(s >= 0 && s <= 4)) throw new RangeError(`candidate ${id} needs a reranker score from 0 to 4, got ${s}`);
    return { id, rerankerScore: s, initialRank: i + 1 };
  }).sort((a, b) => b.rerankerScore - a.rerankerScore || a.initialRank - b.initialRank);
}

export interface SemanticHit {
  id: string;
  sourceUri: string;
  status: string;
  score: number;
  rerankerScore: number | null;
  caption: string | null;
}
export interface SemanticAnswer {
  key: string;
  text: string;
  score: number;
}

/** Read hits, reranker scores, captions and extractive answers out of a semantic response. */
export function parseSemantic(body: any): { hits: SemanticHit[]; answers: SemanticAnswer[] } {
  if (!Array.isArray(body?.value)) throw new Error("search response has no value array");
  const hits = body.value.map((d: Record<string, any>) => ({
    id: d.id,
    sourceUri: d.sourceUri,
    status: d.status,
    score: d["@search.score"],
    rerankerScore: d["@search.rerankerScore"] ?? null,
    caption: d["@search.captions"]?.[0]?.text ?? null,
  }));
  const answers = (body["@search.answers"] ?? []).map((a: Record<string, any>) => ({ key: a.key, text: a.text, score: a.score }));
  return { hits, answers };
}

export async function semanticSearch(http: Http, endpoint: string, index: string, request: SemanticRequest): Promise<{ hits: SemanticHit[]; answers: SemanticAnswer[] }> {
  const response = await http({ method: "POST", url: `${endpoint}/indexes/${encodeURIComponent(index)}/docs/search?api-version=${SEARCH_API}`, body: request, audience: "search" });
  if (response.status !== 200) throw new Error(`semantic search failed: ${response.status} ${azureMessage(response)}`.trim());
  return parseSemantic(response.body);
}
