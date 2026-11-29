/** What a finished Northbank course must contain: governance, evaluation and operations artefacts. */
export type Kind = "governance" | "evaluation" | "operations";

export interface Requirement {
  id: string;
  module: number;
  kind: Kind;
  description: string;
  /** Metrics that must be present, each a finite number in [0, 1] and at least its minimum. */
  metrics?: Record<string, number>;
  /** The artefact must be measured on a held-out set, not on the questions used for tuning. */
  heldOut?: boolean;
}

export const REQUIRED: Requirement[] = [
  { id: "northbank-schema", module: 2, kind: "governance", description: "Index schema with approval, status and effective-date fields, validated" },
  { id: "server-governance-filter", module: 6, kind: "governance", description: "Approved-only, in-date filter built and enforced on the server" },
  { id: "security-trimming", module: 6, kind: "governance", description: "Per-user trimming from validated group claims" },
  { id: "keyless-access-plan", module: 6, kind: "governance", description: "Keyless, least-privilege role plan" },
  { id: "injection-defence", module: 6, kind: "governance", description: "Retrieved text kept as delimited data; tool authority on the server" },
  { id: "retrieval-bake-off", module: 5, kind: "evaluation", description: "BM25, vector, hybrid and semantic compared", metrics: { "mrr@5": 0.5 } },
  { id: "retrieval-metrics", module: 7, kind: "evaluation", description: "Precision@5, Recall@5 and NDCG@5 on the labelled set", metrics: { "recall@5": 0.8, "ndcg@5": 0.7 }, heldOut: true },
  { id: "answer-groundedness", module: 7, kind: "evaluation", description: "Groundedness and citation fidelity of generated answers", metrics: { groundedness: 0.9, "citation-fidelity": 0.95 }, heldOut: true },
  { id: "capacity-plan", module: 11, kind: "operations", description: "Costed tier, replica and partition plan" },
  { id: "monitoring-alerts", module: 11, kind: "operations", description: "Throttling and p95 latency alerts with a minimum sample" },
];

/** Marker files in course/.azure that drive the cost banner. */
export const COST_MARKERS = {
  env: ".azure/env.json",
  mayExist: ".azure/resources-may-exist.json",
  unknown: ".azure/cost-status-unknown.json",
};
