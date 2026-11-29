import { COST_MARKERS, REQUIRED, type Requirement } from "./requirements.ts";

/** What the learner's workspace reports for one artefact. */
export interface ArtefactReport {
  present: boolean;
  testsPassed: boolean;
  metrics?: Record<string, number>;
  heldOut?: boolean;
}

/** A snapshot of the learner's course: artefacts by id, and the cost state. */
export interface Snapshot {
  artefacts: Record<string, ArtefactReport | undefined>;
  /** Cost marker files present under course/, for example ".azure/env.json". */
  costMarkers: string[];
  /** True while the cost record kept outside the checkout exists (only a passing verify removes it). */
  outsideRecord: boolean;
}

export type ItemStatus = "pass" | "missing" | "failing" | "invalid-metric" | "below-target" | "not-held-out";
export interface ItemResult {
  id: string;
  module: number;
  status: ItemStatus;
  detail: string;
}

export type CostState = "verified-zero" | "resources-may-exist" | "unknown";

export interface CompletionReport {
  complete: boolean;
  cost: CostState;
  items: ItemResult[];
  /** Failing items per kind, for the summary. */
  outstanding: Record<Requirement["kind"], number>;
}

/** One requirement against its report: present, tests passing, metrics valid and on target, held out where required. */
export function checkArtefact(requirement: Requirement, report: ArtefactReport | undefined): ItemResult {
  // TODO: in order: missing (no report or not present), failing (tests not passed), invalid-metric (a required metric absent, not
  // TODO: finite or outside [0, 1]), below-target (under its minimum), not-held-out (heldOut required but not true), else pass.
  throw new Error("Not implemented: checkArtefact");
}

/**
 * Cost state, failing closed: an unknown marker wins; any other marker means resources may exist; with no markers,
 * a surviving outside record means course/.azure was lost before a verify passed, so the state is unknown.
 */
export function costState(snapshot: Pick<Snapshot, "costMarkers" | "outsideRecord">): CostState {
  // TODO: fail closed. The unknown marker → unknown; env or may-exist marker → resources-may-exist; no markers but the
  // TODO: outside record still exists → unknown; otherwise verified-zero.
  throw new Error("Not implemented: costState");
}

/** The course is complete only when every requirement passes and cost is verified zero. */
export function checkCompletion(snapshot: Snapshot, requirements: Requirement[] = REQUIRED): CompletionReport {
  // TODO: throw on a duplicate requirement id. Check each requirement with checkArtefact, count non-passing items per kind in
  // TODO: outstanding, and set complete only when every item passes and costState is verified-zero.
  throw new Error("Not implemented: checkCompletion");
}
