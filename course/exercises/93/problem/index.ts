import { type Field } from "./schema.ts";
import { tokenizeFilter } from "./odata.ts";
import { validateFilter } from "./filter.ts";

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

/* ── The Northbank model-choice scorecard: a chat model, a small model, embedding models and a code model, one role at a time ── */

export type Role = "answer" | "rewrite" | "embed" | "filter";
export type ModelKind = "chat" | "small" | "embedding" | "code";
/** Which kinds of model can fill each role in the Northbank flow. */
export const ROLE_KINDS: Record<Role, ModelKind[]> = { answer: ["chat", "small"], rewrite: ["chat", "small"], embed: ["embedding"], filter: ["code"] };

/** One measured candidate for one role. Quality comes from your labelled set (Module 7), latency and cost from your own tests. */
export interface Candidate {
  name: string;
  model: string;
  kind: ModelKind;
  role: Role;
  /**
   * Answer: groundedness pass rate. Rewrite: share of rewrites that keep Recall@5. Embed: Recall@5. Filter: share of
   * generated filters that pass checkGeneratedFilter and match the expected filter. All 0–1.
   */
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
  filter: { minQuality: 0.95, maxP95Ms: 2000, maxCostPer1k: 40 },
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
  // TODO: throw on a duplicate candidate name. For each role (answer, rewrite, embed, filter): reject candidates with thresholdFailures (keep the reasons),
  // TODO: score the rest with scoreOptions over quality, p95Ms and costPer1k (ROLE_CRITERIA), and set reindex for embed
  // TODO: when the winner's model differs from field.model.
  throw new Error("Not implemented: northbankScorecard");
}

/* ── The code-model role: route a code task, and treat the generated code as untrusted output ── */

export type TaskType = "answer-question" | "rewrite-query" | "embed-text" | "generate-filter";
export interface Route {
  role: Role | null;
  kinds: ModelKind[];
  reason: string;
}
const ROUTES: Record<TaskType, { role: Role; reason: string }> = {
  "answer-question": { role: "answer", reason: "a grounded answer is open-ended language: a chat model (or a small model that meets the bar) writes it" },
  "rewrite-query": { role: "rewrite", reason: "a query rewrite is a short, narrow language task where latency matters most" },
  "embed-text": { role: "embed", reason: "vectors must come from the embedding model that built the index" },
  "generate-filter": {
    role: "filter",
    reason: "an OData filter is code with a formal grammar: a code model writes it, and checkGeneratedFilter validates it against the index schema before any query uses it",
  },
};

/** Which role, and so which kinds of model, a task goes to, with the reason. An unknown task is refused, never guessed. */
export function routeTask(task: unknown): Route {
  // TODO: read only an own string "type"; for a known TaskType return its role, ROLE_KINDS[role] and the reason in ROUTES.
  // TODO: anything else (unknown type, wrong shape, a getter that throws) → { role: null, kinds: [], reason: "unknown task: ..." }.
  throw new Error("Not implemented: routeTask");
}

/** The longest generated filter the checker reads. Anything longer is refused before it is parsed. */
export const MAX_GENERATED_FILTER_LENGTH = 400;

/** What a generated filter may touch: the index's fields, the fields the user may filter on, and the server's governance filter. */
export interface FilterPolicy {
  fields: Field[];
  /** Fields the generated filter may use. Governance fields (approval, dates the server enforces) stay out of this list. */
  allowedFields: string[];
  /** The server's governance filter (step 2.3), always and-ed in front of the generated one. */
  governance: string;
}
export interface GeneratedFilterCheck {
  ok: boolean;
  /** The filter to send, `(governance) and (generated)`, only when ok; otherwise null and the query isn't run. */
  filter: string | null;
  problems: string[];
}

/**
 * Problems with the server's own filter policy. Call it at startup and refuse to serve filters while it returns any;
 * checkGeneratedFilter checks the same again before every use. A governance filter that is empty, or that fails step
 * 2.3's validateFilter against the policy's fields, is a problem, so it fails closed. It never throws.
 */
export function filterPolicyProblems(policy: FilterPolicy): string[] {
  // TODO: fields and allowedFields must be lists ("the filter policy must have fields and allowedFields lists"); an empty
  // TODO: governance → "the policy has no governance filter, so no generated filter is used"; each validateFilter problem
  // TODO: of the governance filter → "the policy's governance filter is invalid, so no generated filter is used: <rule>: <message>";
  // TODO: unreadable input → "the filter policy can't be read: <message>".
  throw new Error("Not implemented: filterPolicyProblems");
}

/**
 * Check a code model's output before it is used as an OData $filter. The output is untrusted text: it is never executed or
 * evaluated, only read as a string. It must be a string of at most MAX_GENERATED_FILTER_LENGTH printable ASCII characters,
 * pass step 2.3's validateFilter against the index schema (so functions such as search.ismatch, a bare `true`, comments,
 * stray characters and unbalanced quotes are syntax errors), and use only allowedFields. When it passes, the governance
 * filter is and-ed in front, so even a filter that matches everything can only narrow the governed set. The policy is read
 * once into a copy, and the checks and the filter sent use only that copy. Any failure means no filter and no query. It
 * never throws.
 */
export function checkGeneratedFilter(output: unknown, policy: FilterPolicy): GeneratedFilterCheck {
  // TODO: first read the policy once (its own fields, allowedFields and governance, each field copied) and check that copy
  // TODO: as filterPolicyProblems does: any problem refuses with those problems. Use only the copy from here on.
  // TODO: never throw, never execute or evaluate the output. Refuse (ok false, filter null, problems) when the output is not a
  // TODO: string, longer than MAX_GENERATED_FILTER_LENGTH (checked before parsing), has a character outside printable ASCII,
  // TODO: is empty, fails validateFilter (each problem as "<rule>: <message>", without repeating a rule the message starts with), uses a field outside allowedFields
  // TODO: ("field-not-allowed: ..."), or the policy has no governance filter. Otherwise filter = "(<governance>) and (<filter>)".
  throw new Error("Not implemented: checkGeneratedFilter");
}

/** A code model as the app sees it: a request in, untrusted output back. */
export type CodeModel = (request: string) => unknown;

/** Route a filter request to the code-model role, call the model, and check its output. A model that throws gives no filter. */
export function generateFilter(model: CodeModel, request: string, policy: FilterPolicy): GeneratedFilterCheck & { route: Route } {
  // TODO: route with routeTask({ type: "generate-filter" }), call the model in a try/catch (a throw → "the code model failed: ..."),
  // TODO: and return checkGeneratedFilter's result with the route.
  throw new Error("Not implemented: generateFilter");
}

/** The Northbank index fields a filter can see (step 2.3's approved design), and the two a generated filter may use. */
export const NORTHBANK_FILTER_POLICY: FilterPolicy = {
  fields: [
    { name: "id", type: "Edm.String", key: true, searchable: false, filterable: true },
    { name: "chunk", type: "Edm.String", searchable: true, filterable: false, sortable: false, facetable: false },
    { name: "category", type: "Edm.String", searchable: false, filterable: true },
    { name: "effectiveDate", type: "Edm.DateTimeOffset", filterable: true },
    { name: "expiryDate", type: "Edm.DateTimeOffset", filterable: true },
    { name: "approved", type: "Edm.Boolean", filterable: true },
  ],
  allowedFields: ["category", "effectiveDate"],
  governance: "approved eq true and effectiveDate le 2026-12-01T00:00:00Z and (expiryDate eq null or expiryDate ge 2026-12-01T00:00:00Z)",
};
