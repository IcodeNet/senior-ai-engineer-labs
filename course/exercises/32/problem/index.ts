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
  // TODO: name SEMANTIC_CONFIG; titleField title; prioritizedContentFields [chunk]; prioritizedKeywordsFields [].
  throw new Error("Not implemented: northbankSemanticConfiguration");
}

/**
 * Add (or replace) the Northbank semantic configuration on an index definition read from the service, and make it the
 * default. Everything else is kept, so a PUT of the result is an in-place update; `@odata` metadata from a GET is dropped.
 */
export function withSemantic<T extends IndexDefinition>(index: T): T & { semantic: SemanticSettings } {
  // TODO: copy the index without @odata keys, keep other semantic configurations, add (or replace) the Northbank one and make it the default.
  throw new Error("Not implemented: withSemantic");
}

/** The checks the service applies to a semantic section: names, the default, and searchable, retrievable text fields. */
export function validateSemantic(index: SemanticIndex): Problem[] {
  // TODO: at most 100 configurations; unique names; each needs a title, content or keywords field; every field exists, is
  // Edm.String or Collection(Edm.String), searchable and retrievable; the default configuration exists.
  throw new Error("Not implemented: validateSemantic");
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
  // TODO: refuse empty or * text; answers 0–10 ("extractive|count-N" when > 0); top 1–50; captions "extractive|highlight-false";
  // queryType semantic, the Northbank configuration, the governance filter, the usual select; a vector adds one vector query with k 50.
  throw new Error("Not implemented: semanticRequest");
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
  // TODO: validate window; take the first `window` candidates; each needs a score 0–4; sort by score descending, then initial rank.
  throw new Error("Not implemented: rerank");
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
  // TODO: hits from value (@search.score, @search.rerankerScore or null, first caption text or null); answers from @search.answers.
  throw new Error("Not implemented: parseSemantic");
}

export async function semanticSearch(http: Http, endpoint: string, index: string, request: SemanticRequest): Promise<{ hits: SemanticHit[]; answers: SemanticAnswer[] }> {
  // TODO: POST <endpoint>/indexes/<index>/docs/search?api-version=SEARCH_API (audience search); non-200 throws with Azure's message.
  throw new Error("Not implemented: semanticSearch");
}
