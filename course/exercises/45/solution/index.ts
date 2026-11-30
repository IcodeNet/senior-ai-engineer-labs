import { createHash } from "node:crypto";

/** A seeded generator (mulberry32), so a gate gives the same verdict for the same scores. Provided. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Interval {
  meanDiff: number;
  low: number;
  high: number;
}

/**
 * Paired bootstrap of the difference candidate − baseline. Both runs score the same questions in the same order, so
 * each resample draws questions and takes their differences: question difficulty cancels out.
 */
export function pairedBootstrapDiff(baseline: number[], candidate: number[], options: { iterations?: number; seed?: number; confidence?: number } = {}): Interval {
  const { iterations = 2000, seed = 1, confidence = 0.95 } = options;
  if (baseline.length !== candidate.length) throw new Error("paired runs need the same number of questions");
  if (baseline.length < 2) throw new Error("a confidence interval needs at least two questions");
  if (!Number.isInteger(iterations) || iterations < 100) throw new RangeError("use at least 100 bootstrap iterations");
  if (!(confidence > 0 && confidence < 1)) throw new RangeError("confidence must be between 0 and 1");
  const diffs = candidate.map((c, i) => c - baseline[i]);
  const n = diffs.length;
  const random = mulberry32(seed);
  const means: number[] = [];
  for (let i = 0; i < iterations; i++) {
    let sum = 0;
    for (let j = 0; j < n; j++) sum += diffs[Math.floor(random() * n)];
    means.push(sum / n);
  }
  means.sort((x, y) => x - y);
  const tail = (1 - confidence) / 2;
  const at = (q: number) => means[Math.min(iterations - 1, Math.max(0, Math.floor(q * iterations)))];
  return { meanDiff: diffs.reduce((s, d) => s + d, 0) / n, low: at(tail), high: at(1 - tail) };
}

/** Per-question scores for one evaluation run, by metric, in the order of `ids`. */
export interface RunScores {
  ids: string[];
  metrics: Record<string, number[]>;
}
export interface MetricPolicy {
  /** The candidate's mean must not fall below this, whatever the baseline did. */
  min?: number;
  /** The largest drop in the mean that is tolerated even when it is significant. */
  maxDrop: number;
  /** A critical metric fails on any significant drop, however small. */
  critical?: boolean;
}
export interface Policy {
  metrics: Record<string, MetricPolicy>;
  iterations?: number;
  seed?: number;
  confidence?: number;
}
export type Verdict = "pass" | "warn" | "fail";
export interface MetricResult {
  metric: string;
  verdict: Verdict;
  baseline: number;
  candidate: number;
  interval: Interval;
  reason: string;
}

const mean = (values: number[]) => values.reduce((s, v) => s + v, 0) / values.length;

/** Compare a candidate run with the baseline, metric by metric, and give one overall verdict. */
export function gate(baseline: RunScores, candidate: RunScores, policy: Policy): { verdict: Verdict; results: MetricResult[] } {
  if (baseline.ids.length !== candidate.ids.length || baseline.ids.some((id, i) => id !== candidate.ids[i]))
    throw new Error("the runs cover different questions: compare runs on the same evaluation set");
  const results: MetricResult[] = [];
  for (const [metric, rule] of Object.entries(policy.metrics)) {
    const b = baseline.metrics[metric];
    const c = candidate.metrics[metric];
    if (!b || !c) throw new Error(`both runs need scores for ${metric}`);
    if (b.length !== baseline.ids.length || c.length !== candidate.ids.length) throw new Error(`${metric} needs one score per question`);
    const interval = pairedBootstrapDiff(b, c, policy);
    const row = { metric, baseline: mean(b), candidate: mean(c), interval };
    const significantDrop = interval.high < 0;
    if (rule.min !== undefined && row.candidate < rule.min) results.push({ ...row, verdict: "fail", reason: `below the minimum of ${rule.min}` });
    else if (significantDrop && (rule.critical || -interval.meanDiff > rule.maxDrop))
      results.push({ ...row, verdict: "fail", reason: rule.critical ? "significant drop in a critical metric" : `significant drop larger than ${rule.maxDrop}` });
    else if (interval.meanDiff < 0) results.push({ ...row, verdict: "warn", reason: significantDrop ? "significant but tolerated drop" : "drop within noise" });
    else results.push({ ...row, verdict: "pass", reason: interval.low > 0 ? "significant improvement" : "no drop" });
  }
  const verdict: Verdict = results.some((r) => r.verdict === "fail") ? "fail" : results.some((r) => r.verdict === "warn") ? "warn" : "pass";
  return { verdict, results };
}

/** The questions where the candidate scores lower, largest drop first: what a reviewer reads when the gate fails. */
export function regressions(baseline: RunScores, candidate: RunScores, metric: string): { id: string; drop: number }[] {
  const b = baseline.metrics[metric];
  const c = candidate.metrics[metric];
  if (!b || !c) throw new Error(`both runs need scores for ${metric}`);
  return baseline.ids
    .map((id, i) => ({ id, drop: b[i] - c[i] }))
    .filter((r) => r.drop > 0)
    .sort((x, y) => y.drop - x.drop || x.id.localeCompare(y.id));
}

/* ── The gate in CI: this step's gate, and Foundry's evaluation GitHub Action (preview) beside it ── */

/** Foundry's evaluation GitHub Action. It is in **preview**: no SLA, and not recommended for production workloads. */
export const FOUNDRY_EVAL_ACTION = "microsoft/ai-agent-evals";

/** One query in a Foundry evaluation dataset; ground_truth and context are mapped to the evaluators that use them. */
export interface DatasetRow {
  query: string;
  ground_truth?: string;
  context?: string;
}
/** The data file the Action reads: a name, the evaluators to run, and the queries. */
export interface FoundryDataset {
  name: string;
  evaluators: string[];
  data: DatasetRow[];
}

/** Every action a workflow uses, each pinned to a reviewed full commit SHA. */
export interface ActionPins {
  checkout: string;
  setupNode: string;
  azureLogin: string;
  evals: string;
}
export interface WorkflowOptions {
  pins: ActionPins;
  /** The dataset file, relative to the repository root. */
  dataPath: string;
  /** sha256 of that file, so the gate runs on exactly the reviewed dataset. */
  datasetSha256: string;
  /** Foundry agents as name:version. */
  candidateAgent: string;
  baselineAgent: string;
  /** The model deployment the Action uses for its judge evaluators. */
  deployment: string;
}
export interface Step {
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, string>;
  "continue-on-error"?: boolean;
}
export interface Job {
  name: string;
  "runs-on": string;
  if?: string;
  needs?: string;
  environment?: string;
  /** Job-level permissions replace the workflow's for this job. */
  permissions?: Record<string, string>;
  "continue-on-error"?: boolean;
  steps: Step[];
}
export interface Workflow {
  name: string;
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  jobs: Record<string, Job>;
}

/** A small YAML writer for workflow objects: maps, lists, booleans and strings, with multi-line strings as blocks. Provided. */
export function toYaml(value: unknown, indent = 0): string {
  const pad = " ".repeat(indent);
  const scalar = (v: unknown): string => {
    if (typeof v === "boolean" || typeof v === "number") return String(v);
    const s = String(v);
    return /^[A-Za-z_./@-][A-Za-z0-9_ ./@-]*$/.test(s) && !/ $/.test(s) && !/^(true|false|null|yes|no|on|off)$/i.test(s) ? s : JSON.stringify(s);
  };
  const entry = (key: string, v: unknown): string => {
    if (typeof v === "string" && v.includes("\n")) return `${pad}${key}: |\n${v.replace(/\n$/, "").split("\n").map((l) => `${pad}  ${l}`).join("\n")}\n`;
    if (Array.isArray(v)) return v.length ? `${pad}${key}:\n${toYaml(v, indent + 2)}` : `${pad}${key}: []\n`;
    if (v && typeof v === "object") return Object.keys(v).length ? `${pad}${key}:\n${toYaml(v, indent + 2)}` : `${pad}${key}: {}\n`;
    return `${pad}${key}: ${scalar(v)}\n`;
  };
  if (Array.isArray(value))
    return value
      .map((item) => {
        if (item && typeof item === "object" && !Array.isArray(item)) {
          const body = toYaml(item, indent + 2);
          return `${pad}- ${body.slice(indent + 2)}`;
        }
        return `${pad}- ${scalar(item)}\n`;
      })
      .join("");
  return Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => entry(scalar(k), v))
    .join("");
}

const SHA = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const AGENT = /^[A-Za-z0-9][A-Za-z0-9_-]*:\d+$/;

/** Build the Action's data file from the held-out questions. Evaluators come from the project's evaluator catalog. */
export function foundryDataset(name: string, evaluators: string[], rows: DatasetRow[]): FoundryDataset {
  if (!name.trim()) throw new Error("the dataset needs a name");
  if (evaluators.length === 0) throw new Error("the dataset needs at least one evaluator");
  if (new Set(evaluators).size !== evaluators.length) throw new Error("an evaluator is listed twice");
  if (rows.length === 0) throw new Error("the dataset needs at least one query");
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.query?.trim()) throw new Error("every row needs a query");
    if (seen.has(row.query)) throw new Error(`query "${row.query}" appears twice`);
    seen.add(row.query);
  }
  return { name, evaluators: [...evaluators], data: rows.map((r) => ({ ...r })) };
}

/** The file's bytes as committed (two-space JSON and a final newline), and their sha256: what the workflow verifies. */
export function datasetFile(dataset: FoundryDataset): { text: string; sha256: string } {
  const text = `${JSON.stringify(dataset, null, 2)}\n`;
  return { text, sha256: createHash("sha256").update(text).digest("hex") };
}

/**
 * The CI workflow. The course gate runs on every pull request and fails the job on a regression. The Foundry Action
 * (preview) runs beside it only when the repository opts in, only for same-repository pull requests or a dispatch from
 * the default branch, and compares the candidate agent with the baseline on the same pinned dataset.
 */
export function qualityGateWorkflow(o: WorkflowOptions): Workflow {
  const verify: Step = { name: "Verify the pinned dataset", run: `echo "${o.datasetSha256}  ${o.dataPath}" | sha256sum -c -` };
  return {
    name: "Northbank quality gate",
    on: { pull_request: { paths: ["api/**", "eval/**", "prompts/**"] }, workflow_dispatch: {} },
    permissions: { contents: "read" },
    jobs: {
      "course-gate": {
        name: "Course gate (paired bootstrap)",
        "runs-on": "ubuntu-latest",
        steps: [
          { uses: `actions/checkout@${o.pins.checkout}` },
          { uses: `actions/setup-node@${o.pins.setupNode}`, with: { "node-version": "22" } },
          verify,
          { name: "Gate the candidate against the baseline", run: "npm ci\nnpm run eval:gate -- --baseline eval/baseline-scores.json --candidate eval/candidate-scores.json\n" },
        ],
      },
      "foundry-eval": {
        name: "Foundry agent evaluation (preview)",
        "runs-on": "ubuntu-latest",
        needs: "course-gate",
        if:
          "vars.FOUNDRY_EVAL_GATE == 'true' && ((github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository) || (github.event_name == 'workflow_dispatch' && github.ref_name == github.event.repository.default_branch))",
        environment: "live-evaluation",
        permissions: { contents: "read", "id-token": "write" },
        steps: [
          { uses: `actions/checkout@${o.pins.checkout}` },
          verify,
          {
            name: "Azure login (OpenID Connect)",
            uses: `azure/login@${o.pins.azureLogin}`,
            with: { "client-id": "${{ secrets.AZURE_CLIENT_ID }}", "tenant-id": "${{ secrets.AZURE_TENANT_ID }}", "subscription-id": "${{ secrets.AZURE_SUBSCRIPTION_ID }}" },
          },
          {
            name: "Evaluate candidate against baseline",
            uses: `${FOUNDRY_EVAL_ACTION}@${o.pins.evals}`,
            with: {
              "azure-ai-project-endpoint": "${{ secrets.AZURE_AI_PROJECT_ENDPOINT }}",
              "deployment-name": o.deployment,
              "agent-ids": `${o.baselineAgent},${o.candidateAgent}`,
              "baseline-agent-id": o.baselineAgent,
              "data-path": `\${{ github.workspace }}/${o.dataPath}`,
            },
          },
        ],
      },
    },
  };
}

/** Everything wrong with a quality-gate workflow, for review before it reaches main. */
export function workflowProblems(workflow: Workflow, dataset: FoundryDataset): string[] {
  const problems: string[] = [];
  if ("pull_request_target" in workflow.on) problems.push("pull_request_target runs fork code with secrets: use pull_request");
  if (!("pull_request" in workflow.on)) problems.push("the gate must run on pull_request");
  if (workflow.permissions.contents !== "read") problems.push("contents permission must be read");
  for (const [scope, level] of Object.entries(workflow.permissions))
    if (level === "write") problems.push(scope === "id-token" ? "id-token: write belongs on the foundry-eval job only, not the whole workflow" : `${scope} must not be write`);
  for (const [id, job] of Object.entries(workflow.jobs)) {
    if (!job.permissions) continue;
    if (job.permissions.contents !== "read") problems.push(`${id}: contents permission must be read`);
    for (const [scope, level] of Object.entries(job.permissions)) if (level === "write" && !(scope === "id-token" && id === "foundry-eval")) problems.push(`${id}: ${scope} must not be write`);
  }
  for (const [id, job] of Object.entries(workflow.jobs))
    for (const step of job.steps) {
      if (!step.uses) continue;
      const [action, ref = ""] = step.uses.split("@");
      if (!SHA.test(ref)) problems.push(`${id}: ${action} is not pinned to a full commit SHA`);
    }
  const verified = (job: Job) => {
    const run = job.steps.find((s) => s.run?.includes("sha256sum -c"))?.run ?? "";
    const m = run.match(/echo "([0-9a-f]+) {2}(\S+)" \| sha256sum -c -/);
    return m && SHA256.test(m[1]) ? { sha: m[1], path: m[2] } : undefined;
  };

  const gateJob = workflow.jobs["course-gate"];
  if (!gateJob) problems.push("there is no course-gate job");
  else {
    if (!verified(gateJob)) problems.push("course-gate: the dataset is not verified against a sha256");
    const gateStep = gateJob.steps.find((s) => s.run?.includes("eval:gate"));
    if (!gateStep) problems.push("course-gate: no step runs the gate");
    if (gateJob.if) problems.push("course-gate: the gate must run on every pull request, without a condition");
    if (gateJob["continue-on-error"] || gateStep?.["continue-on-error"]) problems.push("course-gate: continue-on-error would let a regression merge: the gate must fail the job");
  }

  const foundry = workflow.jobs["foundry-eval"];
  if (foundry) {
    const step = foundry.steps.find((s) => s.uses?.startsWith(`${FOUNDRY_EVAL_ACTION}@`));
    if (!step) problems.push(`foundry-eval: no step uses ${FOUNDRY_EVAL_ACTION}`);
    else {
      const w = step.with ?? {};
      const pinned = verified(foundry);
      if (!pinned) problems.push("foundry-eval: the dataset is not verified against a sha256");
      else if (w["data-path"] !== `\${{ github.workspace }}/${pinned.path}`) problems.push("foundry-eval: data-path must be the verified dataset file");
      if (!/^\$\{\{ secrets\.[A-Z_]+ \}\}$/.test(w["azure-ai-project-endpoint"] ?? "")) problems.push("foundry-eval: the project endpoint must come from a secret");
      if (!w["deployment-name"]) problems.push("foundry-eval: deployment-name is required");
      const agents = (w["agent-ids"] ?? "").split(",").filter(Boolean);
      if (agents.some((a) => !AGENT.test(a))) problems.push("foundry-eval: agent-ids must be name:version");
      const baseline = w["baseline-agent-id"];
      if (!baseline) problems.push("foundry-eval: baseline-agent-id is missing, so the comparison has no fixed baseline");
      else if (!agents.includes(baseline)) problems.push("foundry-eval: the baseline must be one of agent-ids");
      if (agents.length < 2) problems.push("foundry-eval: compare at least the candidate and the baseline");
    }
    const guard = foundry.if ?? "";
    if (!guard.includes("head.repo.full_name == github.repository")) problems.push("foundry-eval: fork pull requests must skip the job");
    if (!/vars\.[A-Z_]+ == 'true'/.test(guard)) problems.push("foundry-eval: the preview job must be opt-in through a repository variable");
    if (!foundry.environment) problems.push("foundry-eval: run in a protected environment");
    if (foundry.permissions?.["id-token"] !== "write") problems.push("foundry-eval: needs id-token: write for the OpenID Connect sign-in");
  }
  if (dataset.evaluators.length === 0) problems.push("the dataset lists no evaluators");
  if (verified(gateJob ?? ({ steps: [] } as unknown as Job))?.sha !== datasetFile(dataset).sha256) problems.push("the verified sha256 is not the dataset's: re-pin it in a reviewed commit");
  return problems;
}

/** The process exit code for a gate result: 1 fails the CI job on a regression; a warning passes with its report. */
export function gateExitCode(result: { verdict: Verdict }): 0 | 1 {
  return result.verdict === "fail" ? 1 : 0;
}
