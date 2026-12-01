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
    on: { pull_request: { paths: ["api/**", "eval/**", "prompts/**"] }, push: { branches: ["main"] }, workflow_dispatch: {} },
    permissions: { contents: "read" },
    jobs: {
      "course-gate": {
        name: "Course gate (paired bootstrap)",
        "runs-on": "ubuntu-latest",
        // What the gate evaluated, for the promote job to deploy unchanged.
        outputs: { agent: "${{ steps.evaluated.outputs.agent }}", "dataset-sha256": "${{ steps.evaluated.outputs.dataset-sha256 }}" },
        steps: [
          { uses: `actions/checkout@${o.pins.checkout}` },
          { uses: `actions/setup-node@${o.pins.setupNode}`, with: { "node-version": "22" } },
          verify,
          { name: "Gate the candidate against the baseline", run: `${GATE_COMMAND}\n` },
          { id: "evaluated", name: "Record what was evaluated", run: `echo "agent=${o.candidateAgent}" >> "$GITHUB_OUTPUT"\necho "dataset-sha256=${o.datasetSha256}" >> "$GITHUB_OUTPUT"\n` },
        ],
      },
      "foundry-eval": {
        name: "Foundry agent evaluation (preview)",
        "runs-on": "ubuntu-latest",
        needs: "course-gate",
        if: FOUNDRY_EVAL_GUARD,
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
      promote: {
        name: "Promote the evaluated agent version to production",
        "runs-on": "ubuntu-latest",
        needs: "course-gate",
        if: "github.event_name == 'push' && github.ref == 'refs/heads/main'",
        environment: "production",
        permissions: { contents: "read", "id-token": "write" },
        steps: [
          { uses: `actions/checkout@${o.pins.checkout}` },
          {
            name: "Azure login (OpenID Connect)",
            uses: `azure/login@${o.pins.azureLogin}`,
            with: { "client-id": "${{ secrets.AZURE_CLIENT_ID }}", "tenant-id": "${{ secrets.AZURE_TENANT_ID }}", "subscription-id": "${{ secrets.AZURE_SUBSCRIPTION_ID }}" },
          },
          { name: "Promote the evaluated version", run: `${PROMOTE_COMMAND}\n` },
        ],
      },
    },
  };
}

const GATE_OUTPUT = /\$\{\{ needs\.course-gate\.outputs\.agent \}\}/;
const REBUILD = /\b(npm run build|docker build|az acr build|eval:gate|npm ci|pip install|azd (deploy|up|package))\b/;
const SECRET_LOGIN = /AZURE_CREDENTIALS|CLIENT_SECRET|client-secret/i;
const SCRIPTED_LOGIN = /\baz\s+login\b|Connect-AzAccount|--service-principal|--password|(^|\s)-p(\s|=|$)/im;
const OTHER_VERSION = /github\.sha|\binputs\.|github\.event\.|\bvars\./;
const VERSION_LITERAL = /[A-Za-z0-9][A-Za-z0-9_-]*:\d+/;
/** The only guard promote accepts, after removing ${{ }} and normalising whitespace. */
export const PROMOTE_GUARD = "github.event_name == 'push' && github.ref == 'refs/heads/main'";
/** The secrets the promote job may read: the three OpenID Connect identifiers, which aren't credentials. */
const OIDC_SECRETS = new Set(["AZURE_CLIENT_ID", "AZURE_TENANT_ID", "AZURE_SUBSCRIPTION_ID"]);
const LOGIN_INPUTS = ["client-id", "subscription-id", "tenant-id"];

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

/** A string as the template compares it: an outer ${{ }} removed, whitespace collapsed. Never used for run. */
const norm = (v: unknown): unknown => (typeof v === "string" ? v.trim().replace(/^\$\{\{([\s\S]*)\}\}$/, "$1").replace(/\s+/g, " ").trim() : v);
const show = (v: unknown) => (v instanceof RegExp ? `a value matching ${v}` : JSON.stringify(v));
/** Whitespace collapsed only: a pattern sees the value as written, so ${{ github.head_ref }} never passes as github.head_ref. */
const spaced = (v: string) => v.trim().replace(/\s+/g, " ");
const matches = (got: unknown, want: Pattern) => typeof got === "string" && (typeof want === "string" ? norm(got) === norm(want) : want.test(spaced(got)));
/** run is compared byte for byte, after removing at most one trailing newline. */
const runMatches = (got: unknown, want: Pattern) => typeof got === "string" && (typeof want === "string" ? got.replace(/\n$/, "") === want : want.test(got.replace(/\n$/, "")));

/** Every difference between a job and its template, each naming the path and the expected value. */
function templateProblems(job: Job, t: Readonly<JobTemplate>, id: string): string[] {
  const out: string[] = [];
  const raw = job as unknown as Record<string, unknown>;
  const jobKeys = Object.keys(t);
  for (const key of Object.keys(job)) if (!jobKeys.includes(key) && key !== "timeout-minutes") out.push(`${id}.${key} isn't in the ${id} template: remove it`);
  if ("timeout-minutes" in job) {
    const minutes = raw["timeout-minutes"];
    if (!(typeof minutes === "number" && Number.isInteger(minutes) && minutes > 0)) out.push(`${id}.timeout-minutes must be a positive integer`);
  }
  for (const key of jobKeys) if (!(key in job)) out.push(`${id}.${key} is missing: expected ${show((t as unknown as Record<string, unknown>)[key])}`);
  for (const key of ["name", "runs-on", "if"] as const) if (t[key] !== undefined && key in job && !matches(raw[key], t[key]!)) out.push(`${id}.${key} must be ${show(t[key])}`);
  if (t.needs !== undefined && "needs" in job) {
    const needs = Array.isArray(job.needs) ? job.needs : [job.needs];
    if (needs.length !== 1 || needs[0] !== t.needs) out.push(`${id}.needs must be "${t.needs}"`);
  }
  if (t.environment !== undefined && "environment" in job) {
    const env = job.environment;
    const want = t.environment.toLowerCase();
    const ok =
      (typeof env === "string" && env.toLowerCase() === want) ||
      (env !== null && typeof env === "object" && Object.keys(env).every((k) => k === "name" || k === "url") && typeof env.name === "string" && env.name.toLowerCase() === want && (env.url === undefined || typeof env.url === "string"));
    if (!ok) out.push(`${id}.environment must be "${t.environment}" (or { name: "${t.environment}", url? })`);
  }
  for (const key of ["permissions", "outputs"] as const) {
    const want = t[key];
    const got = raw[key];
    if (want === undefined || !(key in job)) continue;
    const g = got && typeof got === "object" ? (got as Record<string, unknown>) : {};
    if (Object.keys(g).length !== Object.keys(want).length || Object.entries(want).some(([k, v]) => !matches(g[k], v))) out.push(`${id}.${key} must be ${show(want)}`);
  }
  if (!Array.isArray(job.steps)) return out;
  if (job.steps.length !== t.steps.length) out.push(`${id}.steps has ${job.steps.length} steps: expected ${t.steps.length} (${t.steps.map((s) => s.name ?? s.uses).join(", ")})`);
  t.steps.forEach((want, i) => {
    const got = job.steps[i] as unknown;
    const at = `${id}.steps[${i}]`;
    if (got === undefined) return;
    if (!got || typeof got !== "object") return void out.push(`${at} must be a step object`);
    const step = got as Record<string, unknown>;
    for (const key of Object.keys(step)) if (!(key in want)) out.push(`${at}.${key} isn't in the ${id} template: remove it`);
    for (const key of Object.keys(want)) if (!(key in step)) out.push(`${at}.${key} is missing: expected ${show((want as Record<string, unknown>)[key])}`);
    if (want.uses !== undefined && typeof step.uses === "string") {
      const [action, ref = ""] = step.uses.split("@");
      if (action !== want.uses || !/^(v\d+|[0-9a-f]{40})$/.test(ref)) out.push(`${at}.uses must be ${want.uses}@<v-major or commit SHA>`);
    }
    for (const key of ["id", "name"] as const) if (want[key] !== undefined && key in step && !matches(step[key], want[key]!)) out.push(`${at}.${key} must be ${show(want[key])}`);
    // The command is compared byte for byte: collapsing a newline would split its arguments onto another line.
    if (want.run !== undefined && "run" in step && !runMatches(step.run, want.run))
      out.push(`${at}.run must be exactly ${show(want.run)}, byte for byte (one trailing newline allowed)`);
    if (want.with !== undefined && step.with !== undefined) {
      const lower = Object.fromEntries(Object.entries((step.with ?? {}) as Record<string, unknown>).map(([k, v]) => [k.toLowerCase(), v]));
      const keys = Object.keys(want.with);
      if (Object.keys(lower).length !== keys.length || keys.some((k) => !matches(lower[k], want.with![k]))) out.push(`${at}.with must be exactly ${show(Object.fromEntries(keys.map((k) => [k, show(want.with![k])])))}`);
    }
  });
  return out;
}

/** Every string in a value, so a secrets reference can't hide in a key or a nested object. */
const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => [k, ...strings(x)]) : []);
/** True when a job mentions secrets other than the allowed names, in any form (secrets['X'], toJSON(secrets), spacing). */
const readsOtherSecrets = (job: unknown, allowed: string[]) => {
  const ok = allowed.length ? new RegExp(`\\bsecrets\\.(${allowed.join("|")})\\b`, "g") : undefined;
  return strings(job).some((text) => /\bsecrets\b/.test(ok ? text.replace(ok, "") : text));
};
/** The templates' secrets: the three OpenID Connect identifiers, and the Foundry job's project endpoint. */
const OIDC_SECRET_NAMES = ["AZURE_CLIENT_ID", "AZURE_TENANT_ID", "AZURE_SUBSCRIPTION_ID"];
const ALLOWED_JOBS = ["course-gate", "foundry-eval", "promote"];

/** The course gate and the Foundry job against their templates, and the secrets each may read. */
function gateAndFoundryTemplateProblems(workflow: Workflow): string[] {
  const out: string[] = [];
  const gate = workflow.jobs["course-gate"];
  if (gate) {
    out.push(...templateProblems(gate, COURSE_GATE_JOB, "course-gate"));
    if (readsOtherSecrets(gate, [])) out.push("course-gate: reads secrets: the gate needs none");
  }
  const foundry = workflow.jobs["foundry-eval"];
  if (foundry) {
    out.push(...templateProblems(foundry, FOUNDRY_EVAL_JOB, "foundry-eval"));
    if (readsOtherSecrets(foundry, [...OIDC_SECRET_NAMES, "AZURE_AI_PROJECT_ENDPOINT"]))
      out.push("foundry-eval: reads secrets other than the three OpenID Connect identifiers and AZURE_AI_PROJECT_ENDPOINT");
  }
  return out;
}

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
  const problems: string[] = [];
  const original = workflow.jobs.promote;
  if (!original) return ["there is no promote job: production should get only what passed the gate, through a job that needs it"];
  // The promote job is the only job allowed to touch production, so no other job may sit beside it.
  for (const id of Object.keys(workflow.jobs))
    if (!ALLOWED_JOBS.includes(id)) problems.push(`${id}: only course-gate, foundry-eval and promote may run in this workflow: the promote job is the only one allowed to touch production`);
  if ("workflow_call" in workflow.on) problems.push("workflow_call lets another workflow run this one, and its promote job, from its own trigger: remove it");
  if (!Array.isArray(original.steps)) problems.push("promote: has no steps list (a job-level uses: runs a reusable workflow this validator can't check): use the promote template's steps");
  const promote: Job = Array.isArray(original.steps) ? original : { ...original, steps: [] };
  const needs = Array.isArray(promote.needs) ? promote.needs : promote.needs ? [promote.needs] : [];
  if (!needs.includes("course-gate")) problems.push("promote: needs course-gate, so it runs only after the gate passes and can read what it evaluated");

  // When: exactly a push to main.
  const guard = (promote.if ?? "").trim().replace(/^\$\{\{([\s\S]*)\}\}$/, "$1").replace(/\s+/g, " ").trim();
  if (/\b(always|failure|cancelled)\(\)/.test(guard)) problems.push("promote: always(), failure() or cancelled() in if runs it even when the gate fails or is skipped");
  if (/pull_request/.test(guard)) problems.push("promote: must never run for a pull request: an unmerged change isn't reviewed for production");
  if (guard !== PROMOTE_GUARD) problems.push(`promote: if must be exactly ${PROMOTE_GUARD}, so only a push to main promotes`);
  const push = (workflow.on.push ?? undefined) as { branches?: unknown } | undefined;
  if (!push) problems.push("promote: the workflow must run on push to main, or the promote job never runs");
  else if (!Array.isArray(push.branches) || push.branches.length !== 1 || push.branches[0] !== "main") problems.push("promote: the push trigger must list only main, so no other branch reaches the promote job");

  // Where: the production environment.
  const environment = typeof promote.environment === "string" ? promote.environment : promote.environment?.name;
  if ((environment ?? "").toLowerCase() !== "production")
    problems.push("promote: deploy through the production environment, and give it required reviewers in the repository settings (a setting this validator can't see)");
  if (promote["continue-on-error"] || promote.steps.some((s) => s["continue-on-error"])) problems.push("promote: continue-on-error hides a failed deployment behind a green run");

  // How it signs in: OpenID Connect, and no secret other than the three identifiers.
  if (promote.permissions?.["id-token"] !== "write") problems.push("promote: needs id-token: write for the OpenID Connect sign-in");
  const login = promote.steps.find((s) => s.uses?.startsWith("azure/login@"));
  if (!login) problems.push("promote: sign in with azure/login and OpenID Connect");
  else {
    const keys = Object.keys(login.with ?? {}).map((k) => k.toLowerCase());
    for (const key of LOGIN_INPUTS) if (!keys.includes(key)) problems.push(`promote: azure/login needs ${key} for OpenID Connect`);
    const extra = keys.filter((k) => !LOGIN_INPUTS.includes(k));
    if (extra.length) problems.push(`promote: azure/login takes only client-id, tenant-id and subscription-id, not ${extra.join(", ")}: OpenID Connect needs no stored secret`);
  }
  const texts: [string, string][] = [["the job's env", Object.values(promote.env ?? {}).join(" ")]];
  for (const step of promote.steps)
    texts.push([step.name ?? step.uses ?? "a step", [step.run ?? "", ...Object.values(step.with ?? {}), ...Object.values(step.env ?? {})].join(" ")]);
  for (const [where, text] of texts) {
    const secrets = [...text.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]).filter((name) => !OIDC_SECRETS.has(name));
    if (secrets.length || SECRET_LOGIN.test(text)) problems.push(`promote: ${where} uses a client secret: sign in with OpenID Connect instead (only AZURE_CLIENT_ID, AZURE_TENANT_ID and AZURE_SUBSCRIPTION_ID may be read)`);
  }

  // What it deploys: checkout, azure/login and one run step, deploying exactly the gate's output.
  for (const step of promote.steps)
    if (step.uses && !/^(actions\/checkout|azure\/login)@/.test(step.uses)) problems.push(`promote: ${step.uses.split("@")[0]} isn't allowed here: the promote job only checks out, signs in and deploys`);
  const runs = promote.steps.filter((s) => s.run !== undefined);
  if (runs.length > 1) problems.push("promote: use one deploy step, so every command in it deploys the version the gate evaluated");
  for (const step of runs) {
    const run = step.run ?? "";
    const name = step.name ?? "a step";
    if (SCRIPTED_LOGIN.test(run)) problems.push(`promote: ${name} signs in from a script (az login, Connect-AzAccount, a password): use azure/login with OpenID Connect`);
    if (REBUILD.test(run)) problems.push(`promote: ${name} rebuilds or re-evaluates: promote the artifact the gate evaluated, don't build a new one`);
    if (OTHER_VERSION.test(run)) problems.push(`promote: ${name} reads a version from somewhere other than the gate (github.sha, inputs, the event or vars)`);
    if (VERSION_LITERAL.test(run.replace(/\$\{\{[^}]*\}\}/g, ""))) problems.push(`promote: ${name} names a hard-coded version: take it from needs.course-gate.outputs`);
  }
  if (!runs.some((s) => GATE_OUTPUT.test(s.run ?? ""))) problems.push("promote: no step deploys needs.course-gate.outputs.agent, so nothing ties production to the evaluated version");

  // The gate's side: outputs.agent comes from its own step, which writes agent= to $GITHUB_OUTPUT.
  const gate = workflow.jobs["course-gate"];
  const m = (gate?.outputs?.agent ?? "").match(/^\$\{\{ steps\.([A-Za-z0-9_-]+)\.outputs\.agent \}\}$/);
  const source = m && Array.isArray(gate?.steps) ? gate.steps.find((s) => s.id === m[1]) : undefined;
  if (!source) problems.push("course-gate: outputs.agent must come from one of its own steps, so promote reads the version the gate evaluated");
  else if (!/agent=\S+.*>>\s*"?\$GITHUB_OUTPUT"?/.test(source.run ?? "")) problems.push(`course-gate: step ${source.id} must write agent=<name:version> to $GITHUB_OUTPUT`);

  // Any secrets reference other than the three identifiers, in any form (secrets['X'], toJSON(secrets), spacing).
  if (readsOtherSecrets(promote, OIDC_SECRET_NAMES))
    problems.push("promote: reads secrets other than secrets.AZURE_CLIENT_ID, secrets.AZURE_TENANT_ID and secrets.AZURE_SUBSCRIPTION_ID");
  // Workflow-level defaults and env apply to every job, so they reach promote too.
  if (workflow.defaults !== undefined) problems.push("defaults at workflow level apply to the promote job (a shell or working-directory changes what the deploy command runs): remove them");
  if (strings(workflow.env ?? {}).some((text) => /\bsecrets\b/.test(text))) problems.push("env at workflow level reads secrets, which then reach the promote job: keep secrets out of workflow-level env");
  // The template: the promote job must match PROMOTE_JOB exactly.
  problems.push(...templateProblems(original, PROMOTE_JOB, "promote"));
  return problems;
}

/** Everything wrong with a quality-gate workflow, for review before it reaches main. */
export function workflowProblems(input: Workflow, dataset: FoundryDataset): string[] {
  const problems: string[] = [];
  // A job without a steps list (a job-level uses: calls a reusable workflow) is a finding, never an exception.
  for (const [id, job] of Object.entries(input.jobs))
    if (!Array.isArray(job.steps) && id !== "promote") problems.push(`${id}: has no steps list (a job-level uses: runs a reusable workflow this validator can't check)`);
  const workflow: Workflow = { ...input, jobs: Object.fromEntries(Object.entries(input.jobs).map(([id, job]) => [id, Array.isArray(job.steps) ? job : { ...job, steps: [] }])) };
  if ("pull_request_target" in workflow.on) problems.push("pull_request_target runs fork code with secrets: use pull_request");
  if (!("pull_request" in workflow.on)) problems.push("the gate must run on pull_request");
  if (workflow.permissions.contents !== "read") problems.push("contents permission must be read");
  for (const [scope, level] of Object.entries(workflow.permissions))
    if (level === "write") problems.push(scope === "id-token" ? "id-token: write belongs on the foundry-eval job only (and the promote job), not the whole workflow" : `${scope} must not be write`);
  for (const [id, job] of Object.entries(workflow.jobs)) {
    if (!job.permissions) continue;
    if (job.permissions.contents !== "read") problems.push(`${id}: contents permission must be read`);
    for (const [scope, level] of Object.entries(job.permissions)) if (level === "write" && !(scope === "id-token" && (id === "foundry-eval" || id === "promote"))) problems.push(`${id}: ${scope} must not be write`);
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
  problems.push(...gateAndFoundryTemplateProblems(input));
  problems.push(...promotionProblems(input));
  if (dataset.evaluators.length === 0) problems.push("the dataset lists no evaluators");
  if (verified(gateJob ?? ({ steps: [] } as unknown as Job))?.sha !== datasetFile(dataset).sha256) problems.push("the verified sha256 is not the dataset's: re-pin it in a reviewed commit");
  return problems;
}

/** The process exit code for a gate result: 1 fails the CI job on a regression; a warning passes with its report. */
export function gateExitCode(result: { verdict: Verdict }): 0 | 1 {
  return result.verdict === "fail" ? 1 : 0;
}
