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
  // TODO: same length, at least 2 questions, iterations an integer >= 100, confidence in (0, 1). Take per-question
  // TODO: differences candidate - baseline, resample them with replacement using mulberry32(seed), sort the resampled means and read
  // TODO: the percentiles at (1-confidence)/2 and 1-(1-confidence)/2 (index floor(q * iterations), clamped). Return { meanDiff, low, high }.
  throw new Error("Not implemented: pairedBootstrapDiff");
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
  // TODO: refuse runs whose ids differ ("different questions"), missing metrics ("both runs need scores for <m>") and wrong lengths
  // TODO: ("<m> needs one score per question"). Per policy metric, in order: below min → fail "below the minimum of <min>";
  // TODO: high < 0 and (critical or drop > maxDrop) → fail "significant drop in a critical metric" / "significant drop larger than <maxDrop>";
  // TODO: meanDiff < 0 → warn "significant but tolerated drop" (high < 0) or "drop within noise"; else pass "significant improvement"
  // TODO: (low > 0) or "no drop". Overall: fail if any fail, else warn if any warn, else pass.
  throw new Error("Not implemented: gate");
}

/** The questions where the candidate scores lower, largest drop first: what a reviewer reads when the gate fails. */
export function regressions(baseline: RunScores, candidate: RunScores, metric: string): { id: string; drop: number }[] {
  // TODO: ids where the candidate scores lower, as { id, drop }, largest drop first, then by id.
  throw new Error("Not implemented: regressions");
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
  /** Lets later steps and the job's outputs read this step's outputs. */
  id?: string;
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
  "continue-on-error"?: boolean;
}
export interface Job {
  name: string;
  "runs-on": string;
  if?: string;
  needs?: string | string[];
  /** A GitHub environment, by name or as { name, url }. Its protection rules (required reviewers) live in the repository settings. */
  environment?: string | { name: string; url?: string };
  /** Values later jobs read as needs.<job>.outputs.<name>. */
  outputs?: Record<string, string>;
  /** Job-level permissions replace the workflow's for this job. */
  permissions?: Record<string, string>;
  "continue-on-error"?: boolean;
  env?: Record<string, string>;
  steps: Step[];
}
export interface Workflow {
  name: string;
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  /** Workflow-level defaults and env apply to every job, the promote job included. */
  defaults?: Record<string, unknown>;
  env?: Record<string, string>;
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
  // TODO: a name, at least one evaluator and no duplicate evaluators, at least one row, every row with a query, no
  // TODO: duplicate queries; return copies.
  throw new Error("Not implemented: foundryDataset");
}

/** The file's bytes as committed (two-space JSON and a final newline), and their sha256: what the workflow verifies. */
export function datasetFile(dataset: FoundryDataset): { text: string; sha256: string } {
  // TODO: text = two-space JSON plus "\n"; sha256 = its hex sha256 (createHash).
  throw new Error("Not implemented: datasetFile");
}

/**
 * The CI workflow. The course gate runs on every pull request and fails the job on a regression. The Foundry Action
 * (preview) runs beside it only when the repository opts in, only for same-repository pull requests or a dispatch from
 * the default branch, and compares the candidate agent with the baseline on the same pinned dataset.
 */
export function qualityGateWorkflow(o: WorkflowOptions): Workflow {
  // TODO: on pull_request (paths api/**, eval/**, prompts/**) and workflow_dispatch; workflow permissions contents read only.
  // TODO: course-gate: checkout, setup-node (node 22), verify step `echo "<sha256>  <dataPath>" | sha256sum -c -`, then
  // TODO: "npm ci" and "npm run eval:gate -- --baseline eval/baseline-scores.json --candidate eval/candidate-scores.json".
  // TODO: (COURSE_GATE_JOB, FOUNDRY_EVAL_JOB and PROMOTE_JOB describe each job; GATE_COMMAND and FOUNDRY_EVAL_GUARD are provided.)
  // TODO: foundry-eval: needs course-gate, the opt-in and same-repository guard, environment live-evaluation, job permissions
  // TODO: contents read and id-token write; checkout, verify,
  // TODO: azure/login with secrets, then FOUNDRY_EVAL_ACTION with endpoint secret, deployment-name, agent-ids "baseline,candidate",
  // TODO: baseline-agent-id and data-path "${{ github.workspace }}/<dataPath>". Pin every action with o.pins.
  // TODO: also on push to main. course-gate: a last step with id "evaluated" that writes agent=<candidateAgent> and
  // TODO: dataset-sha256=<sha256> to "$GITHUB_OUTPUT", and job outputs agent and dataset-sha256 from steps.evaluated.outputs.
  // TODO: promote: needs course-gate, if "github.event_name == 'push' && github.ref == 'refs/heads/main'", environment
  // TODO: production, permissions contents read and id-token write; checkout, azure/login (client-id, tenant-id,
  // TODO: subscription-id from secrets), then PROMOTE_COMMAND: PROMOTE_JOB with the pins added.
  throw new Error("Not implemented: qualityGateWorkflow");
}

/** Everything wrong with a quality-gate workflow, for review before it reaches main. */
export function workflowProblems(workflow: Workflow, dataset: FoundryDataset): string[] {
  // TODO: no pull_request_target, pull_request present, workflow contents read and nothing write (id-token belongs on the
  // TODO: foundry-eval job only), job permissions likewise, every uses pinned
  // TODO: to a 40-hex SHA. course-gate: a sha256sum -c step, an eval:gate step, no if, no continue-on-error. foundry-eval: the
  // TODO: Action, data-path = the verified file, endpoint from a secret, deployment-name, name:version agent ids, a baseline
  // TODO: among at least two agents, the fork guard, a vars opt-in, an environment and job-level id-token write. The verified sha256 must be the dataset's.
  // TODO: id-token write is also allowed on the promote job; add promotionProblems(workflow). A job without a steps array
  // TODO: (a job-level uses:) is a finding "<id>: has no steps list", and is then treated as having no steps; never throw.
  // TODO: compare course-gate with COURSE_GATE_JOB and foundry-eval with FOUNDRY_EVAL_JOB the same way promotionProblems
  // TODO: compares promote with PROMOTE_JOB (RegExp template values match the normalised value, or the run byte for byte);
  // TODO: course-gate may read no secrets, foundry-eval only the three AZURE_*_ID and AZURE_AI_PROJECT_ENDPOINT.
  throw new Error("Not implemented: workflowProblems");
}

/** The only guard promote accepts, after removing ${{ }} and normalising whitespace. */
export const PROMOTE_GUARD = "github.event_name == 'push' && github.ref == 'refs/heads/main'";

/** The only deploy command promote accepts, byte for byte (one trailing newline allowed). */
export const PROMOTE_COMMAND = './scripts/promote.sh "${{ needs.course-gate.outputs.agent }}" "${{ needs.course-gate.outputs.dataset-sha256 }}"';
/** The Foundry job's guard: opt-in, same-repository pull requests or a dispatch from the default branch. */
export const FOUNDRY_EVAL_GUARD =
  "vars.FOUNDRY_EVAL_GATE == 'true' && ((github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository) || (github.event_name == 'workflow_dispatch' && github.ref_name == github.event.repository.default_branch))";
/** The course gate's commands, byte for byte (one trailing newline allowed). */
export const GATE_COMMAND = "npm ci\nnpm run eval:gate -- --baseline eval/baseline-scores.json --candidate eval/candidate-scores.json";

/** A template value: an exact string, or a pattern for the parts that depend on the options (pins, dataset, agents). */
type Pattern = string | RegExp;
export interface StepTemplate {
  id?: string;
  name?: string;
  /** The action, without its version: a workflow's may be pinned to @v<major> or a 40-hex commit SHA. */
  uses?: string;
  with?: Record<string, Pattern>;
  run?: Pattern;
}
export interface JobTemplate {
  name: string;
  "runs-on": string;
  needs?: string;
  if?: string;
  environment?: string;
  permissions?: Record<string, string>;
  outputs?: Record<string, string>;
  steps: StepTemplate[];
}
const VERIFY_RUN = /^echo "[0-9a-f]{64} {2}[^\s"$`\\]+" \| sha256sum -c -$/;
const OIDC_LOGIN: StepTemplate = {
  name: "Azure login (OpenID Connect)",
  uses: "azure/login",
  with: { "client-id": "${{ secrets.AZURE_CLIENT_ID }}", "tenant-id": "${{ secrets.AZURE_TENANT_ID }}", "subscription-id": "${{ secrets.AZURE_SUBSCRIPTION_ID }}" },
};

/**
 * Every job of the workflow has a template, and a workflow's job must match it key by key: the same keys at job and step
 * level, the same steps, and the same values. Only whitespace and an outer ${{ }} in exact values (never in run, which is
 * compared byte for byte with one trailing newline allowed; values checked against a pattern keep their ${{ }}), the case of action inputs and of the environment name, an
 * environment url, a positive integer timeout-minutes and the action's version pin can differ.
 */
export const COURSE_GATE_JOB: Readonly<JobTemplate> = Object.freeze({
  name: "Course gate (paired bootstrap)",
  "runs-on": "ubuntu-latest",
  outputs: { agent: "${{ steps.evaluated.outputs.agent }}", "dataset-sha256": "${{ steps.evaluated.outputs.dataset-sha256 }}" },
  steps: [
    { uses: "actions/checkout" },
    { uses: "actions/setup-node", with: { "node-version": "22" } },
    { name: "Verify the pinned dataset", run: VERIFY_RUN },
    { name: "Gate the candidate against the baseline", run: GATE_COMMAND },
    { id: "evaluated", name: "Record what was evaluated", run: /^echo "agent=[A-Za-z0-9][A-Za-z0-9_-]*:\d+" >> "\$GITHUB_OUTPUT"\necho "dataset-sha256=[0-9a-f]{64}" >> "\$GITHUB_OUTPUT"$/ },
  ],
});
export const FOUNDRY_EVAL_JOB: Readonly<JobTemplate> = Object.freeze({
  name: "Foundry agent evaluation (preview)",
  "runs-on": "ubuntu-latest",
  needs: "course-gate",
  if: FOUNDRY_EVAL_GUARD,
  environment: "live-evaluation",
  permissions: { contents: "read", "id-token": "write" },
  steps: [
    { uses: "actions/checkout" },
    { name: "Verify the pinned dataset", run: VERIFY_RUN },
    OIDC_LOGIN,
    {
      name: "Evaluate candidate against baseline",
      uses: FOUNDRY_EVAL_ACTION,
      with: {
        "azure-ai-project-endpoint": "${{ secrets.AZURE_AI_PROJECT_ENDPOINT }}",
        "deployment-name": /^[A-Za-z0-9._-]+$/,
        "agent-ids": /^[A-Za-z0-9][A-Za-z0-9_-]*:\d+(,[A-Za-z0-9][A-Za-z0-9_-]*:\d+)+$/,
        "baseline-agent-id": /^[A-Za-z0-9][A-Za-z0-9_-]*:\d+$/,
        "data-path": /^\$\{\{ github\.workspace \}\}\/[A-Za-z0-9._/-]+$/,
      },
    },
  ],
});
/** The promote job, exactly: the only job allowed to touch production. */
export const PROMOTE_JOB: Readonly<JobTemplate> = Object.freeze({
  name: "Promote the evaluated agent version to production",
  "runs-on": "ubuntu-latest",
  needs: "course-gate",
  if: PROMOTE_GUARD,
  environment: "production",
  permissions: { contents: "read", "id-token": "write" },
  steps: [{ uses: "actions/checkout" }, OIDC_LOGIN, { name: "Promote the evaluated version", run: PROMOTE_COMMAND }],
});

/**
 * The promote job's rules. The job must match PROMOTE_JOB exactly; the checks before that comparison explain the
 * common mistakes in plain words: it needs the gate; its if is exactly PROMOTE_GUARD and the
 * workflow's push trigger lists only main; it deploys through the production environment; it signs in with OpenID
 * Connect (id-token: write, azure/login with exactly client-id, tenant-id and subscription-id) and reads no other
 * secret; its steps are checkout, azure/login and one run step that deploys needs.course-gate.outputs.agent and nothing
 * else, with no rebuild and no continue-on-error. The environment's required reviewers are a repository setting this
 * validator can't see: configure them in GitHub.
 */
export function promotionProblems(workflow: Workflow): string[] {
  // TODO: no promote job → one problem. Otherwise each with a plain reason:
  // TODO:   any job other than course-gate, foundry-eval and promote; on.workflow_call; a promote job without a steps
  // TODO:   array (a job-level uses:) is a finding, never an exception;
  // TODO:   needs includes course-gate; always()/failure()/cancelled() in if; if mentions pull_request; if (without an
  // TODO:   outer ${{ }}, whitespace collapsed) not exactly PROMOTE_GUARD; no push trigger, or push.branches not exactly ["main"];
  // TODO:   environment (string or { name }) not production, case-insensitive; continue-on-error on the job or a step;
  // TODO:   no job id-token write; no azure/login step, or its with keys (case-insensitive) not exactly client-id,
  // TODO:   tenant-id, subscription-id; any secrets.X other than AZURE_CLIENT_ID/TENANT_ID/SUBSCRIPTION_ID (or
  // TODO:   AZURE_CREDENTIALS, CLIENT_SECRET) in job env, step run, with or env ("uses a client secret");
  // TODO:   a uses other than actions/checkout@ or azure/login@; more than one run step; a run step with az login,
  // TODO:   Connect-AzAccount, --service-principal, -p or --password; a rebuild (npm run build, docker build, az acr build,
  // TODO:   eval:gate, npm ci, pip install, azd deploy/up/package); github.sha, inputs., github.event. or vars.; a literal
  // TODO:   name:version outside ${{ }}; no run step with ${{ needs.course-gate.outputs.agent }}; course-gate outputs.agent
  // TODO:   not ${{ steps.<id>.outputs.agent }} of its own step, or that step not writing agent=... >> $GITHUB_OUTPUT.
  // TODO:   any secrets reference other than exactly secrets.AZURE_CLIENT_ID/TENANT_ID/SUBSCRIPTION_ID, in any string of the job
  // TODO:   (secrets['X'], toJSON(secrets), spacing). Then compare the job with PROMOTE_JOB: every extra key ("promote.<key>
  // TODO:   isn't in the promote template"), missing key ("is missing: expected …"), and different value, at job and step
  // TODO:   level, naming the path (timeout-minutes may be a positive integer). The run compares byte for byte with
  // TODO:   PROMOTE_COMMAND after removing one trailing newline. Other exact strings compare after removing an outer ${{ }}
  // TODO:   and collapsing whitespace; a value checked against a pattern only has its whitespace collapsed, so an expression
  // TODO:   such as ${{ github.head_ref }} never passes a pattern meant for a literal; with keys
  // TODO:   case-insensitively; environment "production" or { name: "production", url? } case-insensitively; needs "course-gate"
  // TODO:   or ["course-gate"]; uses <action>@v<major> or @<40-hex SHA>. Also: any workflow-level defaults, and workflow-level
  // TODO:   env that mentions secrets, are findings, because GitHub applies them to every job.
  throw new Error("Not implemented: promotionProblems");
}

/** The process exit code for a gate result: 1 fails the CI job on a regression; a warning passes with its report. */
export function gateExitCode(result: { verdict: Verdict }): 0 | 1 {
  // TODO: 1 for fail, 0 otherwise.
  throw new Error("Not implemented: gateExitCode");
}
