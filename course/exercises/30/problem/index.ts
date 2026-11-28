import { withGovernance } from "./northbank.ts";

/** The vector filter modes of API version 2026-10-01. `strictPostFilter` is a preview mode and is not used here. */
export type FilterMode = "preFilter" | "postFilter";
export const FILTER_MODES: readonly FilterMode[] = ["preFilter", "postFilter"];

export interface VectorQuery {
  kind: "vector";
  vector: number[];
  fields: string;
  k: number;
  exhaustive: boolean;
  weight: number;
}

export interface VectorQueryOptions {
  k: number;
  fields?: string;
  exhaustive?: boolean;
  weight?: number;
}

export interface VectorSearchRequest {
  vectorQueries: VectorQuery[];
  filter: string;
  vectorFilterMode: FilterMode;
  select: string;
  top: number;
}

/** One entry of `vectorQueries`: k nearest neighbours of `vector` in `fields`, optionally exact, with an RRF weight. */
export function vectorQuery(vector: number[], options: VectorQueryOptions): VectorQuery {
  // TODO: validate (non-empty finite vector, positive integer k, positive weight, non-empty fields) and fill the defaults: contentVector, exhaustive false, weight 1.
  throw new Error("Not implemented: vectorQuery");
}

/**
 * A governed vector search request. The governance filter always applies; a caller filter can only narrow it.
 * `top` defaults to the largest k, so every neighbour a query asked for can come back.
 */
export function vectorSearchRequest(
  queries: VectorQuery[],
  asOf: string,
  options: { filter?: string; filterMode?: FilterMode; top?: number } = {},
): VectorSearchRequest {
  // TODO: at least one query; filterMode preFilter (default) or postFilter; top defaults to the largest k; filter = withGovernance(caller filter, asOf); select id,title,chunk,sourceUri,status.
  throw new Error("Not implemented: vectorSearchRequest");
}

export interface StoredVector {
  id: string;
  vector: number[];
  approved: boolean;
}
export interface Hit {
  id: string;
  score: number;
}

export function cosine(a: number[], b: number[]): number {
  // TODO: dot product over the product of the norms; reject different lengths and zero vectors (RangeError).
  throw new Error("Not implemented: cosine");
}

/** Most similar first; equal scores in id order, so results are deterministic. */
function topK(docs: StoredVector[], query: number[], k: number): Hit[] {
  // TODO: score every document with cosine, sort by score descending then id, keep k.
  throw new Error("Not implemented: topK");
}

/** Exact KNN over the documents that pass the filter: the ground truth for every other mode. */
export function exhaustiveKnn(docs: StoredVector[], query: number[], k: number, keep: (d: StoredVector) => boolean = () => true): Hit[] {
  // TODO: the top k of the documents that pass the filter.
  throw new Error("Not implemented: exhaustiveKnn");
}

/**
 * A model of filtered vector search across shards. Document i lives on shard i % shards.
 * preFilter: each shard keeps only matching documents, then finds its top k.
 * postFilter: each shard finds its unfiltered top k, then drops the documents that fail the filter.
 * The shard results are merged into a global top k.
 */
export function filteredKnn(docs: StoredVector[], query: number[], k: number, keep: (d: StoredVector) => boolean, mode: FilterMode, shards = 1): Hit[] {
  // TODO: validate k, shards and mode; document i lives on shard i % shards; preFilter filters then takes each shard's top k,
  // postFilter takes each shard's top k then filters; merge the shard results into a global top k.
  throw new Error("Not implemented: filteredKnn");
}
