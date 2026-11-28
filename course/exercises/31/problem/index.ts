import { withGovernance } from "./northbank.ts";

/** The RRF constant Azure AI Search documents (60). It is unrelated to the k nearest neighbours of a vector query. */
export const RRF_K = 60;

/** One ranked result list fed into fusion: ids best first, and an optional weight (default 1). */
export interface Ranking {
  ids: string[];
  weight?: number;
}
export interface Fused {
  id: string;
  score: number;
  /** 1-based rank of the id in each input list, or null where it is absent. */
  ranks: (number | null)[];
}

/** The contribution of one list to one document: weight / (k + rank), with rank counted from 1. */
export function reciprocalRank(rank: number, k = RRF_K, weight = 1): number {
  // TODO: validate rank (integer >= 1), k (> 0) and weight (> 0), then return weight / (k + rank).
  throw new Error("Not implemented: reciprocalRank");
}

/**
 * Reciprocal Rank Fusion: each document scores the sum of weight / (k + rank) over the lists it appears in.
 * Ties go to the better best rank, then to the id, so the fused order is deterministic.
 * An id repeated within one list counts once, at its first position.
 */
export function rrf(rankings: Ranking[], options: { k?: number; top?: number } = {}): Fused[] {
  // TODO: for each list, give each id (first occurrence only) reciprocalRank(rank, k, weight) and record its rank;
  // sum per id; sort by score, then best rank, then id; keep top (default 50). Reject no lists and a bad top.
  throw new Error("Not implemented: rrf");
}

/** The highest score fusion can produce: first place in every list. It explains why hybrid scores look small. */
export function maxRrfScore(weights: number[], k = RRF_K): number {
  // TODO: the score of a document ranked first in every list.
  throw new Error("Not implemented: maxRrfScore");
}

export interface HybridRequest {
  search: string;
  searchFields: string;
  vectorQueries: { kind: "vector"; vector: number[]; fields: string; k: number; weight: number }[];
  filter: string;
  vectorFilterMode: "preFilter";
  select: string;
  top: number;
}

/**
 * A governed hybrid request: one BM25 query over title and chunk plus one vector query over contentVector, executed in
 * parallel and fused by the service with RRF. `weight` scales the vector list only; the text list keeps weight 1.
 */
export function hybridRequest(text: string, vector: number[], asOf: string, options: { k?: number; top?: number; weight?: number; filter?: string } = {}): HybridRequest {
  // TODO: validate text (not empty or *), vector, k, top and weight; build search + searchFields title,chunk, one weighted
  // vector query over contentVector, the governance filter (withGovernance), preFilter, the usual select and top.
  throw new Error("Not implemented: hybridRequest");
}
