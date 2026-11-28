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
  const { k, fields = "contentVector", exhaustive = false, weight = 1 } = options;
  if (vector.length === 0 || !vector.every(Number.isFinite)) throw new RangeError("vector must be a non-empty list of finite numbers");
  if (!Number.isInteger(k) || k < 1) throw new RangeError(`k must be a positive integer, got ${k}`);
  if (!Number.isFinite(weight) || weight <= 0) throw new RangeError(`weight must be a positive number, got ${weight}`);
  if (!fields.trim()) throw new RangeError("fields must name at least one vector field");
  return { kind: "vector", vector, fields, k, exhaustive, weight };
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
  if (queries.length === 0) throw new RangeError("a vector search needs at least one vector query");
  const filterMode = options.filterMode ?? "preFilter";
  if (!FILTER_MODES.includes(filterMode)) throw new RangeError(`unsupported vectorFilterMode ${filterMode}: use preFilter or postFilter`);
  const top = options.top ?? Math.max(...queries.map((q) => q.k));
  if (!Number.isInteger(top) || top < 1) throw new RangeError(`top must be a positive integer, got ${top}`);
  return { vectorQueries: queries, filter: withGovernance(options.filter, asOf), vectorFilterMode: filterMode, select: "id,title,chunk,sourceUri,status", top };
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
  if (a.length !== b.length) throw new RangeError(`dimensions differ: ${a.length} and ${b.length}`);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) throw new RangeError("cosine is undefined for a zero vector");
  return dot / Math.sqrt(na * nb);
}

/** Most similar first; equal scores in id order, so results are deterministic. */
function topK(docs: StoredVector[], query: number[], k: number): Hit[] {
  return docs
    .map((d) => ({ id: d.id, score: cosine(d.vector, query) }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, k);
}

/** Exact KNN over the documents that pass the filter: the ground truth for every other mode. */
export function exhaustiveKnn(docs: StoredVector[], query: number[], k: number, keep: (d: StoredVector) => boolean = () => true): Hit[] {
  return topK(docs.filter(keep), query, k);
}

/**
 * A model of filtered vector search across shards. Document i lives on shard i % shards.
 * preFilter: each shard keeps only matching documents, then finds its top k.
 * postFilter: each shard finds its unfiltered top k, then drops the documents that fail the filter.
 * The shard results are merged into a global top k.
 */
export function filteredKnn(docs: StoredVector[], query: number[], k: number, keep: (d: StoredVector) => boolean, mode: FilterMode, shards = 1): Hit[] {
  if (!Number.isInteger(k) || k < 1) throw new RangeError(`k must be a positive integer, got ${k}`);
  if (!Number.isInteger(shards) || shards < 1) throw new RangeError(`shards must be a positive integer, got ${shards}`);
  if (!FILTER_MODES.includes(mode)) throw new RangeError(`unsupported filter mode ${mode}`);
  const byId = new Map(docs.map((d) => [d.id, d]));
  const local: Hit[] = [];
  for (let s = 0; s < shards; s++) {
    const shard = docs.filter((_, i) => i % shards === s);
    if (mode === "preFilter") local.push(...topK(shard.filter(keep), query, k));
    else local.push(...topK(shard, query, k).filter((h) => keep(byId.get(h.id)!)));
  }
  return local.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, k);
}
