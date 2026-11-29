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
  const result = (status: ItemStatus, detail: string): ItemResult => ({ id: requirement.id, module: requirement.module, status, detail });
  if (!report?.present) return result("missing", `${requirement.description} (Module ${requirement.module}) is missing`);
  if (!report.testsPassed) return result("failing", `${requirement.id}: tests do not pass`);
  for (const [name, minimum] of Object.entries(requirement.metrics ?? {})) {
    const value = report.metrics?.[name];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1)
      return result("invalid-metric", `${requirement.id}: ${name} is missing or not a number in [0, 1]`);
    if (value < minimum) return result("below-target", `${requirement.id}: ${name} ${value} is below the target ${minimum}`);
  }
  if (requirement.heldOut && report.heldOut !== true) return result("not-held-out", `${requirement.id}: measured on tuning data, not a held-out set`);
  return result("pass", `${requirement.id}: present and passing`);
}

/**
 * Cost state, failing closed: an unknown marker wins; any other marker means resources may exist; with no markers,
 * a surviving outside record means course/.azure was lost before a verify passed, so the state is unknown.
 */
export function costState(snapshot: Pick<Snapshot, "costMarkers" | "outsideRecord">): CostState {
  const markers = new Set(snapshot.costMarkers);
  if (markers.has(COST_MARKERS.unknown)) return "unknown";
  if (markers.has(COST_MARKERS.env) || markers.has(COST_MARKERS.mayExist)) return "resources-may-exist";
  if (snapshot.outsideRecord) return "unknown";
  return "verified-zero";
}

/** The course is complete only when every requirement passes and cost is verified zero. */
export function checkCompletion(snapshot: Snapshot, requirements: Requirement[] = REQUIRED): CompletionReport {
  const ids = new Set<string>();
  for (const r of requirements) {
    if (ids.has(r.id)) throw new Error(`Requirement ${r.id} is listed twice`);
    ids.add(r.id);
  }
  const items = requirements.map((r) => checkArtefact(r, snapshot.artefacts[r.id]));
  const outstanding = { governance: 0, evaluation: 0, operations: 0 };
  items.forEach((item, i) => {
    if (item.status !== "pass") outstanding[requirements[i].kind]++;
  });
  const cost = costState(snapshot);
  return { complete: items.every((i) => i.status === "pass") && cost === "verified-zero", cost, items, outstanding };
}
