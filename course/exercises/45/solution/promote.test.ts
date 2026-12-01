import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { datasetFile, foundryDataset, promotionProblems, qualityGateWorkflow, toYaml, workflowProblems, type Workflow, type WorkflowOptions } from "./index.ts";

const DATASET = foundryDataset("northbank-heldout-v3", ["builtin.groundedness", "builtin.relevance"], [{ query: "Is there a fee for an unarranged overdraft?" }, { query: "How do I freeze my card?" }]);
const sha = (c: string) => c.repeat(40);
const OPTIONS: WorkflowOptions = {
  pins: { checkout: sha("a"), setupNode: sha("b"), azureLogin: sha("c"), evals: sha("d") },
  dataPath: "eval/northbank-heldout-v3.json",
  datasetSha256: datasetFile(DATASET).sha256,
  candidateAgent: "northbank-faq:8",
  baselineAgent: "northbank-faq:7",
  deployment: "gpt-5-mini",
};
const changed = (change: (w: Workflow) => void) => {
  const w = qualityGateWorkflow(OPTIONS);
  change(w);
  return promotionProblems(w).join("\n");
};
const promoteStep = (w: Workflow) => w.jobs.promote.steps.find((s) => s.name === "Promote the evaluated version")!;

describe("promotion after evaluation", () => {
  test("the workflow promotes the evaluated version from main, after the gate, with no problems", () => {
    const w = qualityGateWorkflow(OPTIONS);
    assert.deepEqual(promotionProblems(w), []);
    assert.deepEqual(workflowProblems(w, DATASET), []);
    const yaml = toYaml(w);
    for (const text of ["needs: course-gate", "environment: production", "id-token: write", 'agent: "${{ steps.evaluated.outputs.agent }}"', "needs.course-gate.outputs.agent", "branches:\n      - main"])
      assert.ok(yaml.includes(text), text);
    assert.doesNotMatch(yaml, /creds:|client-secret|AZURE_CREDENTIALS/);
  });

  test("adversarial: a promote job without needs, or with if: always()", () => {
    assert.match(changed((w) => delete w.jobs.promote.needs), /promote: needs course-gate, so it runs only after the gate passes/);
    assert.match(changed((w) => (w.jobs.promote.needs = ["foundry-eval"])), /needs course-gate/);
    assert.match(changed((w) => (w.jobs.promote.if = "always() && github.ref == 'refs/heads/main'")), /always\(\), failure\(\) or cancelled\(\) in if runs it even when the gate fails/);
    assert.match(changed((w) => (w.jobs.promote.if = "${{ !cancelled() }}")), /runs it even when the gate fails/);
    assert.equal(changed((w) => (w.jobs.promote.needs = ["course-gate", "foundry-eval"])), "", "needing the Foundry job as well is allowed");
  });

  test("adversarial: running for a pull request, or no push to main", () => {
    assert.match(changed((w) => (w.jobs.promote.if = "github.event_name == 'pull_request' || (github.event_name == 'push' && github.ref == 'refs/heads/main')")), /must never run for a pull request/);
    assert.match(changed((w) => delete w.jobs.promote.if), /if must allow only a push to main/);
    assert.match(changed((w) => (w.jobs.promote.if = "github.event_name == 'push'")), /if must allow only a push to main/);
    assert.match(changed((w) => delete w.on.push), /must run on push to main, or the promote job never runs/);
  });

  test("adversarial: secrets-based login instead of OpenID Connect", () => {
    const text = changed((w) => {
      const login = w.jobs.promote.steps.find((s) => s.uses?.startsWith("azure/login@"))!;
      login.with = { creds: "${{ secrets.AZURE_CREDENTIALS }}" };
      delete w.jobs.promote.permissions;
    });
    for (const expected of [/azure\/login needs client-id/, /must not take creds or a client secret/, /needs id-token: write/]) assert.match(text, expected);
    assert.match(changed((w) => (promoteStep(w).run = 'az login --service-principal -p "${{ secrets.AZURE_CLIENT_SECRET }}"\n./scripts/promote.sh "${{ needs.course-gate.outputs.agent }}"\n')), /uses a client secret: sign in with OpenID Connect instead/);
    assert.match(changed((w) => (w.jobs.promote.steps = w.jobs.promote.steps.filter((s) => !s.uses?.startsWith("azure/login@")))), /sign in with azure\/login and OpenID Connect/);
  });

  test("adversarial: rebuilding, or promoting a version the gate didn't evaluate", () => {
    assert.match(changed((w) => (promoteStep(w).run = "npm ci\nnpm run build\n./scripts/promote.sh \"${{ needs.course-gate.outputs.agent }}\"\n")), /rebuilds or re-evaluates: promote the artifact the gate evaluated/);
    const hardCoded = changed((w) => (promoteStep(w).run = "./scripts/promote.sh northbank-faq:9\n"));
    assert.match(hardCoded, /names a hard-coded version/);
    assert.match(hardCoded, /no step deploys needs\.course-gate\.outputs\.agent/);
    assert.match(changed((w) => (w.jobs["course-gate"].outputs = { agent: "northbank-faq:8" })), /course-gate: outputs\.agent must come from one of its own steps/);
    assert.match(changed((w) => (w.jobs["course-gate"].steps = w.jobs["course-gate"].steps.filter((s) => s.id !== "evaluated"))), /outputs\.agent must come from one of its own steps/);
  });

  test("production goes through a protected environment, whose reviewers the validator can't see", () => {
    assert.match(changed((w) => delete w.jobs.promote.environment), /deploy through the production environment, and give it required reviewers in the repository settings \(a setting this validator can't see\)/);
    assert.match(changed((w) => (w.jobs.promote.environment = "staging")), /production environment/);
    assert.equal(changed((w) => (w.jobs.promote.environment = { name: "production", url: "https://northbank.example" })), "");
    assert.match(changed((w) => delete w.jobs.promote), /there is no promote job/);
    const extra = qualityGateWorkflow(OPTIONS);
    extra.jobs.promote.permissions = { contents: "read", "id-token": "write", deployments: "write" };
    assert.match(workflowProblems(extra, DATASET).join("\n"), /promote: deployments must not be write/);
  });
});
