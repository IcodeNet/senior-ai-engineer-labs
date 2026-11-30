import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { FOUNDRY_EVAL_ACTION, datasetFile, foundryDataset, gate, gateExitCode, qualityGateWorkflow, toYaml, workflowProblems, type Policy, type RunScores, type Workflow, type WorkflowOptions } from "./index.ts";

const DATASET = foundryDataset("northbank-heldout-v3", ["builtin.groundedness", "builtin.relevance", "builtin.task_adherence"], [
  { query: "Is there a fee for an unarranged overdraft?", ground_truth: "No. Northbank charges no fee for an unarranged overdraft." },
  { query: "How do I freeze my card?", ground_truth: "Freeze it in the app under Card, then Freeze card." },
]);
const sha = (c: string) => c.repeat(40);
const OPTIONS: WorkflowOptions = {
  pins: { checkout: sha("a"), setupNode: sha("b"), azureLogin: sha("c"), evals: sha("d") },
  dataPath: "eval/northbank-heldout-v3.json",
  datasetSha256: datasetFile(DATASET).sha256,
  candidateAgent: "northbank-faq:8",
  baselineAgent: "northbank-faq:7",
  deployment: "gpt-5-mini",
};
const workflow = (): Workflow => qualityGateWorkflow(OPTIONS);
const problems = (w: Workflow) => workflowProblems(w, DATASET).join("\n");

describe("the dataset the Action reads", () => {
  test("lists its evaluators and queries, and refuses an empty or duplicated one", () => {
    assert.deepEqual(DATASET.evaluators, ["builtin.groundedness", "builtin.relevance", "builtin.task_adherence"]);
    assert.throws(() => foundryDataset("x", [], DATASET.data), /at least one evaluator/);
    assert.throws(() => foundryDataset("x", ["builtin.relevance"], [{ query: "a" }, { query: "a" }]), /appears twice/);
  });

  test("is pinned by the sha256 of its committed bytes: one changed query changes the pin", () => {
    const { text, sha256 } = datasetFile(DATASET);
    assert.equal(JSON.parse(text).name, "northbank-heldout-v3");
    assert.match(sha256, /^[0-9a-f]{64}$/);
    assert.equal(datasetFile(DATASET).sha256, sha256);
    const edited = { ...DATASET, data: [{ ...DATASET.data[0], query: "Is there a fee?" }, DATASET.data[1]] };
    assert.notEqual(datasetFile(edited).sha256, sha256);
  });
});

describe("the workflow", () => {
  test("a well-formed workflow has no problems", () => {
    assert.deepEqual(workflowProblems(workflow(), DATASET), []);
  });

  test("the YAML runs the Action on the pinned dataset with its evaluators, against a fixed baseline", () => {
    const yaml = toYaml(workflow());
    assert.ok(yaml.includes(`uses: ${FOUNDRY_EVAL_ACTION}@${sha("d")}`));
    assert.ok(yaml.includes(`echo \\"${OPTIONS.datasetSha256}  eval/northbank-heldout-v3.json\\" | sha256sum -c -`));
    assert.ok(yaml.includes('data-path: "${{ github.workspace }}/eval/northbank-heldout-v3.json"'));
    assert.ok(yaml.includes('agent-ids: "northbank-faq:7,northbank-faq:8"'));
    assert.ok(yaml.includes("baseline-agent-id: \"northbank-faq:7\""));
    assert.ok(yaml.includes('azure-ai-project-endpoint: "${{ secrets.AZURE_AI_PROJECT_ENDPOINT }}"'));
    assert.ok(yaml.includes("environment: live-evaluation"));
    assert.ok(JSON.parse(datasetFile(DATASET).text).evaluators.includes("builtin.groundedness"));
  });

  test("every action is pinned to a full commit SHA; a tag is not enough", () => {
    const w = workflow();
    w.jobs["foundry-eval"].steps[3].uses = `${FOUNDRY_EVAL_ACTION}@v3-beta`;
    assert.match(problems(w), /microsoft\/ai-agent-evals is not pinned to a full commit SHA/);
  });

  test("a missing or unknown baseline, and a single agent, are caught", () => {
    const w = workflow();
    const step = w.jobs["foundry-eval"].steps[3];
    delete step.with!["baseline-agent-id"];
    assert.match(problems(w), /baseline-agent-id is missing/);
    step.with!["baseline-agent-id"] = "northbank-faq:6";
    step.with!["agent-ids"] = "northbank-faq:8";
    const text = problems(w);
    assert.match(text, /baseline must be one of agent-ids/);
    assert.match(text, /at least the candidate and the baseline/);
  });

  test("the dataset must be the verified one, at the reviewed sha256", () => {
    const moved = workflow();
    moved.jobs["foundry-eval"].steps[3].with!["data-path"] = "${{ github.workspace }}/eval/other.json";
    assert.match(problems(moved), /data-path must be the verified dataset file/);
    const changed = foundryDataset("northbank-heldout-v3", ["builtin.relevance"], DATASET.data);
    assert.match(workflowProblems(workflow(), changed).join(), /not the dataset's: re-pin it/);
  });

  test("the course gate fails the job on a regression: no condition, no continue-on-error", () => {
    const soft = workflow();
    soft.jobs["course-gate"].steps[3]["continue-on-error"] = true;
    assert.match(problems(soft), /continue-on-error would let a regression merge/);
    const skipped = workflow();
    skipped.jobs["course-gate"].if = "github.event_name == 'workflow_dispatch'";
    assert.match(problems(skipped), /must run on every pull request/);
  });

  test("the preview job is opt-in, skips forks, uses secrets, and never pull_request_target", () => {
    const w = workflow();
    w.on = { pull_request_target: {} };
    w.jobs["foundry-eval"].if = "true";
    w.jobs["foundry-eval"].steps[3].with!["azure-ai-project-endpoint"] = "https://northbank.services.ai.azure.com/api/projects/faq";
    const text = problems(w);
    for (const expected of [/pull_request_target/, /fork pull requests must skip/, /opt-in through a repository variable/, /endpoint must come from a secret/]) assert.match(text, expected);
  });
});

describe("each weakened workflow is caught", () => {
  const caught = (change: (w: Workflow) => void, expected: RegExp) => {
    const w = workflow();
    change(w);
    assert.match(problems(w), expected);
  };
  const verifyStep = (w: Workflow, job: string) => w.jobs[job].steps.findIndex((s) => s.run?.includes("sha256sum -c"));

  test("the preview job without its protected environment", () => caught((w) => delete w.jobs["foundry-eval"].environment, /run in a protected environment/));
  test("continue-on-error on the course-gate job itself", () => caught((w) => (w.jobs["course-gate"]["continue-on-error"] = true), /continue-on-error would let a regression merge/));
  test("the dataset check removed from the course gate", () => caught((w) => w.jobs["course-gate"].steps.splice(verifyStep(w, "course-gate"), 1), /course-gate: the dataset is not verified/));
  test("the dataset check removed from the Foundry job", () => caught((w) => w.jobs["foundry-eval"].steps.splice(verifyStep(w, "foundry-eval"), 1), /foundry-eval: the dataset is not verified/));
  test("a course gate with no gate step", () => caught((w) => (w.jobs["course-gate"].steps = w.jobs["course-gate"].steps.filter((s) => !s.run?.includes("eval:gate"))), /no step runs the gate/));
  test("no pull_request trigger", () => caught((w) => (w.on = { workflow_dispatch: {} }), /must run on pull_request/));
  test("contents not read, or another scope set to write", () => {
    caught((w) => (w.permissions = { contents: "write" }), /contents permission must be read[\s\S]*contents must not be write/);
    caught((w) => (w.permissions = { contents: "read", "pull-requests": "write" }), /pull-requests must not be write/);
    caught((w) => (w.jobs["course-gate"].permissions = { contents: "read", issues: "write" }), /course-gate: issues must not be write/);
  });
  test("id-token: write at workflow level, or missing from the Foundry job", () => {
    caught((w) => (w.permissions = { contents: "read", "id-token": "write" }), /id-token: write belongs on the foundry-eval job only/);
    caught((w) => (w.jobs["course-gate"].permissions = { contents: "read", "id-token": "write" }), /course-gate: id-token must not be write/);
    caught((w) => delete w.jobs["foundry-eval"].permissions, /needs id-token: write/);
  });
  test("a job that grants contents: write", () => caught((w) => (w.jobs["foundry-eval"].permissions = { contents: "write", "id-token": "write" }), /foundry-eval: contents permission must be read[\s\S]*foundry-eval: contents must not be write/));
  test("a Foundry job without the evaluation Action", () =>
    caught((w) => (w.jobs["foundry-eval"].steps = w.jobs["foundry-eval"].steps.filter((s) => !s.uses?.startsWith(`${FOUNDRY_EVAL_ACTION}@`))), /foundry-eval: no step uses microsoft\/ai-agent-evals/));
  test("a short SHA pin is not a full commit SHA", () => caught((w) => (w.jobs["course-gate"].steps[0].uses = "actions/checkout@aaaaaaa"), /actions\/checkout is not pinned to a full commit SHA/));
  test("no deployment-name for the judge", () => caught((w) => delete w.jobs["foundry-eval"].steps[3].with!["deployment-name"], /deployment-name is required/));
  test("agent ids that aren't name:version", () => caught((w) => (w.jobs["foundry-eval"].steps[3].with!["agent-ids"] = "northbank-faq:7,northbank-faq-latest"), /agent-ids must be name:version/));
  test("a dataset with no evaluators, or one listed twice", () => {
    assert.match(workflowProblems(workflow(), { ...DATASET, evaluators: [] }).join(), /the dataset lists no evaluators/);
    assert.throws(() => foundryDataset("x", ["builtin.relevance", "builtin.relevance"], DATASET.data), /listed twice/);
  });
  test("the committed file ends with exactly one newline, so its sha256 is stable", () => {
    const { text, sha256 } = datasetFile(DATASET);
    assert.ok(text.endsWith("}\n") && !text.endsWith("\n\n"));
    assert.notEqual(sha256, createHash("sha256").update(text.trimEnd()).digest("hex"));
    assert.equal(sha256, createHash("sha256").update(`${JSON.stringify(DATASET, null, 2)}\n`).digest("hex"));
  });
});

describe("failing CI on a regression", () => {
  const ids = Array.from({ length: 20 }, (_, i) => `e${i + 1}`);
  const run = (recall: number[]): RunScores => ({ ids, metrics: { recall } });
  const policy: Policy = { metrics: { recall: { maxDrop: 0, critical: true, min: 0.6 } }, seed: 11 };
  const base = ids.map(() => 1);

  test("a significant recall drop exits 1; a wobble warns and exits 0", () => {
    assert.equal(gateExitCode(gate(run(base), run(base.map((v, i) => (i % 3 === 0 ? 0.5 : v))), policy)), 1);
    const wobble = gate(run(base), run(base.map((v, i) => (i === 4 ? 0.5 : v))), policy);
    assert.deepEqual([wobble.verdict, gateExitCode(wobble)], ["warn", 0]);
    assert.equal(gateExitCode(gate(run(base), run(base), policy)), 0);
  });
});
