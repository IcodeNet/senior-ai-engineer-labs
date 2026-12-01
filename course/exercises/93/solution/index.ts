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
  return { answer: decide("answer"), rewrite: decide("rewrite"), embed: decide("embed"), filter: decide("filter") };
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
  try {
    const type = task !== null && typeof task === "object" && Object.hasOwn(task, "type") ? (task as Record<string, unknown>).type : undefined;
    if (typeof type === "string" && Object.hasOwn(ROUTES, type)) {
      const { role, reason } = ROUTES[type as TaskType];
      return { role, kinds: [...ROLE_KINDS[role]], reason };
    }
  } catch {
    // an unreadable task is refused below
  }
  return { role: null, kinds: [], reason: `unknown task: use one of ${Object.keys(ROUTES).join(", ")}` };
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

/** A checker problem as one line: "<rule>: <message>", without repeating a rule the message already starts with. */
const problemText = (p: { rule: string; message: string }) => (p.message.startsWith(`${p.rule}: `) ? p.message : `${p.rule}: ${p.message}`);

/** A list's own elements, read once, or null when it isn't a dense list. */
function ownList(value: unknown): unknown[] | null {
  if (!Array.isArray(value)) return null;
  const length = value.length;
  const out: unknown[] = [];
  for (let i = 0; i < length; i++) {
    if (!Object.hasOwn(value, i)) return null;
    out.push(value[i]);
  }
  return out;
}

/**
 * Read the policy once into plain values: its own fields, allowedFields and governance, each read a single time, with each
 * field copied. Every check and the filter that is sent use this copy, so a getter can't show the checks one policy and the
 * query another. It can throw on unreadable input, which each caller turns into its own fail-closed result.
 */
function policySnapshot(policy: unknown): { policy: FilterPolicy | null; issues: string[] } {
  const own = (key: string) => (Object.hasOwn(policy as object, key) ? (policy as Record<string, unknown>)[key] : undefined);
  const noLists = { policy: null, issues: ["the filter policy must have fields and allowedFields lists"] };
  if (!policy || typeof policy !== "object") return noLists;
  const rawFields = ownList(own("fields"));
  const rawAllowed = ownList(own("allowedFields"));
  const governance = own("governance");
  if (!rawFields || !rawAllowed) return noLists;
  if (!rawFields.every((f) => f !== null && typeof f === "object") || !rawAllowed.every((a) => typeof a === "string"))
    return { policy: null, issues: ["the filter policy's fields must be objects and its allowedFields must be names"] };
  const fields = rawFields.map((f) => ({ ...(f as Field) }));
  if (typeof governance !== "string" || governance.trim() === "") return { policy: null, issues: ["the policy has no governance filter, so no generated filter is used"] };
  const snapshot: FilterPolicy = { fields, allowedFields: rawAllowed as string[], governance: governance.trim() };
  const issues = validateFilter(snapshot.governance, fields).map((p) => `the policy's governance filter is invalid, so no generated filter is used: ${problemText(p)}`);
  return issues.length > 0 ? { policy: null, issues } : { policy: snapshot, issues: [] };
}

/**
 * Problems with the server's own filter policy. Call it at startup and refuse to serve filters while it returns any;
 * checkGeneratedFilter checks the same again before every use. A governance filter that is empty, or that fails step
 * 2.3's validateFilter against the policy's fields, is a problem, so it fails closed. It never throws.
 */
export function filterPolicyProblems(policy: FilterPolicy): string[] {
  try {
    return policySnapshot(policy).issues;
  } catch (e) {
    let detail = "an unreadable value";
    try {
      if (e instanceof Error && typeof e.message === "string") detail = e.message;
    } catch {
      // keep the generic detail
    }
    return [`the filter policy can't be read: ${detail}`];
  }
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
  const refuse = (problems: string[]): GeneratedFilterCheck => ({ ok: false, filter: null, problems });
  try {
    // The server's own policy first: a governance filter that doesn't pass the same checker means no filter at all.
    const { policy: checked, issues } = policySnapshot(policy);
    if (!checked) return refuse(issues);
    if (typeof output !== "string") return refuse([`the model's output is ${output === null ? "null" : typeof output}, not text`]);
    if (output.length > MAX_GENERATED_FILTER_LENGTH) return refuse([`the filter is ${output.length} characters, more than ${MAX_GENERATED_FILTER_LENGTH}`]);
    if (/[^\x20-\x7E]/.test(output)) return refuse(["the filter has characters outside printable ASCII, such as a newline, a control character or a look-alike letter"]);
    const filter = output.trim();
    if (filter === "") return refuse(["the filter is empty"]);
    const problems = validateFilter(filter, checked.fields).map(problemText);
    if (problems.length > 0) return refuse(problems);
    const allowed = new Set(checked.allowedFields);
    const disallowed = [...new Set(tokenizeFilter(filter).filter((t) => t.kind === "field" && !allowed.has(t.value)).map((t) => t.value))];
    if (disallowed.length > 0) return refuse(disallowed.map((name) => `field-not-allowed: ${name} is not a field the generated filter may use`));
    return { ok: true, filter: `(${checked.governance}) and (${filter})`, problems: [] };
  } catch (e) {
    let detail = "an unreadable value";
    try {
      if (e instanceof Error && typeof e.message === "string") detail = e.message;
    } catch {
      // keep the generic detail
    }
    return refuse([`the filter could not be checked: ${detail}`]);
  }
}

/** A code model as the app sees it: a request in, untrusted output back. */
export type CodeModel = (request: string) => unknown;

/** Route a filter request to the code-model role, call the model, and check its output. A model that throws gives no filter. */
export function generateFilter(model: CodeModel, request: string, policy: FilterPolicy): GeneratedFilterCheck & { route: Route } {
  const route = routeTask({ type: "generate-filter" });
  let output: unknown;
  try {
    output = model(request);
  } catch (e) {
    let detail = "an unreadable error";
    try {
      if (e instanceof Error && typeof e.message === "string") detail = e.message;
    } catch {
      // keep the generic detail
    }
    return { ok: false, filter: null, problems: [`the code model failed: ${detail}`], route };
  }
  return { ...checkGeneratedFilter(output, policy), route };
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
