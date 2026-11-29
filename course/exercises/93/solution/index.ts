export interface Criterion {
  name: string;
  /** Relative importance; weights are normalised to sum to 1. */
  weight: number;
  direction: "higher-is-better" | "lower-is-better";
  /** Hard constraints on the raw value: an option outside them is eliminated, whatever its score. */
  min?: number;
  max?: number;
}

export interface Option {
  name: string;
  values: Record<string, number>;
}

export interface Elimination {
  name: string;
  criterion: string;
  reason: "below-min" | "above-max";
}

export interface Scorecard {
  ranking: { name: string; score: number }[];
  eliminated: Elimination[];
  winner: string | null;
}

export interface Flip {
  criterion: string;
  direction: "increase" | "decrease";
  winner: string | null;
}

export interface Sensitivity {
  baseWinner: string | null;
  robust: boolean;
  flips: Flip[];
}

function value(option: Option, criterion: string): number {
  const v = option.values[criterion];
  if (v === undefined) throw new Error(`option ${option.name} has no value for ${criterion}`);
  return v;
}

export function normaliseWeights(criteria: Criterion[]): Record<string, number> {
  if (criteria.some(c => c.weight < 0)) throw new RangeError("weights must not be negative");
  const total = criteria.reduce((sum, c) => sum + c.weight, 0);
  if (total === 0) throw new RangeError("at least one weight must be positive");
  return Object.fromEntries(criteria.map(c => [c.name, c.weight / total]));
}

export function scoreOptions(options: Option[], criteria: Criterion[]): Scorecard {
  const weights = normaliseWeights(criteria);
  const eliminated: Elimination[] = [];
  const eligible: Option[] = [];
  for (const option of options) {
    let failed: Elimination | null = null;
    for (const c of criteria) {
      const v = value(option, c.name);
      if (c.min !== undefined && v < c.min) failed = { name: option.name, criterion: c.name, reason: "below-min" };
      else if (c.max !== undefined && v > c.max) failed = { name: option.name, criterion: c.name, reason: "above-max" };
      if (failed) break;
    }
    if (failed) eliminated.push(failed);
    else eligible.push(option);
  }

  const scores = new Map(eligible.map(option => [option.name, 0]));
  for (const c of criteria) {
    const values = eligible.map(option => value(option, c.name));
    const low = Math.min(...values);
    const high = Math.max(...values);
    for (const option of eligible) {
      const raw = value(option, c.name);
      let normalised = high === low ? 1 : (raw - low) / (high - low);
      if (c.direction === "lower-is-better" && high !== low) normalised = 1 - normalised;
      scores.set(option.name, (scores.get(option.name) ?? 0) + weights[c.name] * normalised);
    }
  }
  const ranking = [...scores.entries()]
    .map(([name, score]) => ({ name, score }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return { ranking, eliminated, winner: ranking[0]?.name ?? null };
}

export function sensitivity(options: Option[], criteria: Criterion[], change = 0.2): Sensitivity {
  if (!(change > 0 && change < 1)) throw new RangeError("change must be strictly between 0 and 1");
  const baseWinner = scoreOptions(options, criteria).winner;
  const flips: Flip[] = [];
  for (const target of criteria) {
    for (const direction of ["increase", "decrease"] as const) {
      const factor = direction === "increase" ? 1 + change : 1 - change;
      const adjusted = criteria.map(c => (c.name === target.name ? { ...c, weight: c.weight * factor } : c));
      const winner = scoreOptions(options, adjusted).winner;
      if (winner !== baseWinner) flips.push({ criterion: target.name, direction, winner });
    }
  }
  return { baseWinner, robust: flips.length === 0, flips };
}

/* ── The Northbank model-choice scorecard: a chat model, a small model and embedding models, one role at a time ── */

export type Role = "answer" | "rewrite" | "embed";
export type ModelKind = "chat" | "small" | "embedding";
/** Which kinds of model can fill each role in the Northbank flow. */
export const ROLE_KINDS: Record<Role, ModelKind[]> = { answer: ["chat", "small"], rewrite: ["chat", "small"], embed: ["embedding"] };

/** One measured candidate for one role. Quality comes from your labelled set (Module 7), latency and cost from your own tests. */
export interface Candidate {
  name: string;
  model: string;
  kind: ModelKind;
  role: Role;
  /** Answer: groundedness pass rate. Rewrite: share of rewrites that keep Recall@5. Embed: Recall@5. All 0–1. */
  quality: number;
  p95Ms: number;
  /** Pence per 1,000 requests at forecast prompt and output sizes. */
  costPer1k: number;
  /** Embedding output dimensions (embedding models only). */
  dimensions?: number;
}
export interface RoleThreshold {
  minQuality: number;
  maxP95Ms: number;
  maxCostPer1k: number;
}
/** The index's vector field: the model that produced its vectors and their dimensions. */
export interface VectorField {
  model: string;
  dimensions: number;
}

/** Northbank's non-negotiables per role, agreed before anyone looks at scores. */
export const NORTHBANK_THRESHOLDS: Record<Role, RoleThreshold> = {
  answer: { minQuality: 0.85, maxP95Ms: 4000, maxCostPer1k: 200 },
  rewrite: { minQuality: 0.9, maxP95Ms: 800, maxCostPer1k: 20 },
  embed: { minQuality: 0.8, maxP95Ms: 300, maxCostPer1k: 5 },
};
/** The Northbank index's vector field (step 4.3): text-embedding-3-small at 1,536 dimensions. */
export const NORTHBANK_VECTOR_FIELD: VectorField = { model: "text-embedding-3-small", dimensions: 1536 };
/** Criteria for the candidates that pass every threshold. */
export const ROLE_CRITERIA: Criterion[] = [
  { name: "quality", weight: 4, direction: "higher-is-better" },
  { name: "p95Ms", weight: 3, direction: "lower-is-better" },
  { name: "costPer1k", weight: 3, direction: "lower-is-better" },
];

/**
 * Can this embedding candidate serve the index? Its dimensions must equal the vector field's. A different model with the
 * same dimensions still needs every document re-embedded and reindexed, because vectors from different models aren't comparable.
 */
export function embeddingFit(candidate: Candidate, field: VectorField): { fits: boolean; reindex: boolean; reasons: string[] } {
  if (candidate.kind !== "embedding") throw new Error(`${candidate.name} is not an embedding model`);
  if (candidate.dimensions === undefined) return { fits: false, reindex: false, reasons: [`${candidate.name} declares no dimensions`] };
  if (candidate.dimensions !== field.dimensions) return { fits: false, reindex: false, reasons: [`dimensions ${candidate.dimensions} do not match the index's vector field (${field.dimensions})`] };
  return { fits: true, reindex: candidate.model !== field.model, reasons: [] };
}

/** Every threshold a candidate misses for its role, in the order quality, latency, cost (plus kind and embedding fit). */
export function thresholdFailures(candidate: Candidate, threshold: RoleThreshold, field: VectorField): string[] {
  const reasons: string[] = [];
  if (!ROLE_KINDS[candidate.role].includes(candidate.kind)) reasons.push(`a ${candidate.kind} model cannot fill the ${candidate.role} role`);
  if (candidate.quality < threshold.minQuality) reasons.push(`quality ${candidate.quality} is below ${threshold.minQuality}`);
  if (candidate.p95Ms > threshold.maxP95Ms) reasons.push(`P95 ${candidate.p95Ms} ms is above ${threshold.maxP95Ms} ms`);
  if (candidate.costPer1k > threshold.maxCostPer1k) reasons.push(`cost ${candidate.costPer1k}p per 1,000 requests is above ${threshold.maxCostPer1k}p`);
  if (candidate.role === "embed" && candidate.kind === "embedding") reasons.push(...embeddingFit(candidate, field).reasons);
  return reasons;
}

export interface RoleDecision {
  winner: string | null;
  ranking: { name: string; score: number }[];
  rejected: { name: string; reasons: string[] }[];
  /** True when the chosen embedding model differs from the one that built the index. */
  reindex: boolean;
}

/** Choose a model per role: reject every candidate that misses a threshold, then score the rest with the weighted scorecard. */
export function northbankScorecard(candidates: Candidate[], field: VectorField = NORTHBANK_VECTOR_FIELD, thresholds: Record<Role, RoleThreshold> = NORTHBANK_THRESHOLDS): Record<Role, RoleDecision> {
  const names = new Set<string>();
  for (const c of candidates) {
    if (names.has(c.name)) throw new Error(`duplicate candidate ${c.name}`);
    names.add(c.name);
  }
  const decide = (role: Role): RoleDecision => {
    const rejected: RoleDecision["rejected"] = [];
    const passing: Option[] = [];
    for (const c of candidates.filter((c) => c.role === role)) {
      const reasons = thresholdFailures(c, thresholds[role], field);
      if (reasons.length > 0) rejected.push({ name: c.name, reasons });
      else passing.push({ name: c.name, values: { quality: c.quality, p95Ms: c.p95Ms, costPer1k: c.costPer1k } });
    }
    const card = scoreOptions(passing, ROLE_CRITERIA);
    const chosen = candidates.find((c) => c.name === card.winner);
    return { winner: card.winner, ranking: card.ranking, rejected, reindex: role === "embed" && chosen !== undefined && chosen.model !== field.model };
  };
  return { answer: decide("answer"), rewrite: decide("rewrite"), embed: decide("embed") };
}
