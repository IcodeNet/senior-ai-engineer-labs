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

export function normaliseWeights(criteria: Criterion[]): Record<string, number> {
  // TODO: weights by name, summing to 1.
  throw new Error("Not implemented: normaliseWeights");
}

export function scoreOptions(options: Option[], criteria: Criterion[]): Scorecard {
  // TODO: eliminate on hard constraints, min-max normalise, weight, rank.
  throw new Error("Not implemented: scoreOptions");
}

export function sensitivity(options: Option[], criteria: Criterion[], change = 0.2): Sensitivity {
  // TODO: nudge each weight up and down and record winner changes.
  throw new Error("Not implemented: sensitivity");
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
  // TODO: not an embedding model → throw. No dimensions → does not fit ("declares no dimensions").
  // TODO: dimensions ≠ field.dimensions → does not fit ("dimensions <d> do not match the index's vector field (<f>)").
  // TODO: otherwise fits; reindex when candidate.model ≠ field.model.
  throw new Error("Not implemented: embeddingFit");
}

/** Every threshold a candidate misses for its role, in the order quality, latency, cost (plus kind and embedding fit). */
export function thresholdFailures(candidate: Candidate, threshold: RoleThreshold, field: VectorField): string[] {
  // TODO: a kind not in ROLE_KINDS[role] ("a <kind> model cannot fill the <role> role"); quality below minQuality;
  // TODO: P95 above maxP95Ms; cost above maxCostPer1k; and for an embedding model in the embed role, embeddingFit's reasons.
  throw new Error("Not implemented: thresholdFailures");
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
  // TODO: throw on a duplicate candidate name. For each role: reject candidates with thresholdFailures (keep the reasons),
  // TODO: score the rest with scoreOptions over quality, p95Ms and costPer1k (ROLE_CRITERIA), and set reindex for embed
  // TODO: when the winner's model differs from field.model.
  throw new Error("Not implemented: northbankScorecard");
}
