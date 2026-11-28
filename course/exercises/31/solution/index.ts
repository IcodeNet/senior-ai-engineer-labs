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
  if (!Number.isInteger(rank) || rank < 1) throw new RangeError(`rank must be a positive integer, got ${rank}`);
  if (!Number.isFinite(k) || k <= 0) throw new RangeError(`k must be a positive number, got ${k}`);
  if (!Number.isFinite(weight) || weight <= 0) throw new RangeError(`weight must be a positive number, got ${weight}`);
  return weight / (k + rank);
}

/**
 * Reciprocal Rank Fusion: each document scores the sum of weight / (k + rank) over the lists it appears in.
 * Ties go to the better best rank, then to the id, so the fused order is deterministic.
 * An id repeated within one list counts once, at its first position.
 */
export function rrf(rankings: Ranking[], options: { k?: number; top?: number } = {}): Fused[] {
  const k = options.k ?? RRF_K;
  const top = options.top ?? 50;
  if (rankings.length === 0) throw new RangeError("fusion needs at least one ranking");
  if (!Number.isInteger(top) || top < 1) throw new RangeError(`top must be a positive integer, got ${top}`);
  const fused = new Map<string, Fused>();
  rankings.forEach((ranking, list) => {
    const seen = new Set<string>();
    let rank = 0;
    for (const id of ranking.ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      rank++;
      const entry = fused.get(id) ?? { id, score: 0, ranks: rankings.map(() => null) };
      entry.score += reciprocalRank(rank, k, ranking.weight ?? 1);
      entry.ranks[list] = rank;
      fused.set(id, entry);
    }
  });
  const best = (f: Fused) => Math.min(...f.ranks.filter((r): r is number => r !== null));
  return [...fused.values()].sort((a, b) => b.score - a.score || best(a) - best(b) || a.id.localeCompare(b.id)).slice(0, top);
}

/** The highest score fusion can produce: first place in every list. It explains why hybrid scores look small. */
export function maxRrfScore(weights: number[], k = RRF_K): number {
  return weights.reduce((sum, w) => sum + reciprocalRank(1, k, w), 0);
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
  const { k = 50, top = 10, weight = 1 } = options;
  if (!text.trim() || text.trim() === "*") throw new RangeError("a hybrid query needs real search text");
  if (vector.length === 0) throw new RangeError("a hybrid query needs a query vector");
  if (!Number.isInteger(k) || k < 1) throw new RangeError(`k must be a positive integer, got ${k}`);
  if (!Number.isInteger(top) || top < 1) throw new RangeError(`top must be a positive integer, got ${top}`);
  if (!Number.isFinite(weight) || weight <= 0) throw new RangeError(`weight must be a positive number, got ${weight}`);
  return {
    search: text,
    searchFields: "title,chunk",
    vectorQueries: [{ kind: "vector", vector, fields: "contentVector", k, weight }],
    filter: withGovernance(options.filter, asOf),
    vectorFilterMode: "preFilter",
    select: "id,title,chunk,sourceUri,status",
    top,
  };
}
