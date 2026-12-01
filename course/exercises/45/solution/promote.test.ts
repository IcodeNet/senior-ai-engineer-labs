import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { PROMOTE_GUARD, datasetFile, foundryDataset, promotionProblems, qualityGateWorkflow, toYaml, workflowProblems, type Workflow, type WorkflowOptions } from "./index.ts";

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
    assert.match(changed((w) => delete w.jobs.promote.if), /if must be exactly github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
    assert.match(changed((w) => (w.jobs.promote.if = "github.event_name == 'push'")), /if must be exactly github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
    assert.match(changed((w) => delete w.on.push), /must run on push to main, or the promote job never runs/);
  });

  test("adversarial: secrets-based login instead of OpenID Connect", () => {
    const text = changed((w) => {
      const login = w.jobs.promote.steps.find((s) => s.uses?.startsWith("azure/login@"))!;
      login.with = { creds: "${{ secrets.AZURE_CREDENTIALS }}" };
      delete w.jobs.promote.permissions;
    });
    for (const expected of [/azure\/login needs client-id/, /azure\/login takes only client-id, tenant-id and subscription-id, not creds/, /needs id-token: write/]) assert.match(text, expected);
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

  test("the reviewer's bypasses: a widened or inverted if, or a push trigger for other branches", () => {
    for (const guard of [
      `${PROMOTE_GUARD} || true`,
      "github.event_name == 'push' || github.ref == 'refs/heads/main'",
      `${PROMOTE_GUARD} || github.event_name == 'workflow_dispatch'`,
      `!(${PROMOTE_GUARD})`,
    ])
      assert.match(changed((w) => (w.jobs.promote.if = guard)), /if must be exactly/, guard);
    assert.equal(changed((w) => (w.jobs.promote.if = `\${{  github.event_name == 'push'\n  && github.ref == 'refs/heads/main' }}`)), "", "the canonical guard in ${{ }} and other whitespace passes");
    assert.match(changed((w) => (w.on.push = { branches: ["main", "**"] })), /push trigger must list only main/);
  });

  test("the reviewer's bypasses: stored secrets reach the sign-in by another name or route", () => {
    const login = (w: Workflow) => w.jobs.promote.steps.find((s) => s.uses?.startsWith("azure/login@"))!;
    assert.match(changed((w) => (login(w).with = { ...login(w).with, Creds: "${{ secrets.AZURE_CREDENTIALS }}" })), /takes only client-id, tenant-id and subscription-id, not creds/);
    assert.match(changed((w) => (login(w).with = { ...login(w).with, "Client-Secret": "${{ secrets.SP }}" })), /not client-secret[\s\S]*uses a client secret/);
    const scripted = changed((w) => {
      const step = promoteStep(w);
      step.run = 'az login --service-principal -u "$ID" -p "$SP_PASSWORD" --tenant "$T"\n./scripts/promote.sh "${{ needs.course-gate.outputs.agent }}"\n';
      step.env = { SP_PASSWORD: "${{ secrets.SP_PASSWORD }}" };
    });
    assert.match(scripted, /signs in from a script/);
    assert.match(scripted, /uses a client secret/);
    assert.match(changed((w) => (w.jobs.promote.env = { AZURE_CLIENT_SECRET: "${{ secrets.AZURE_CLIENT_SECRET }}" })), /the job's env uses a client secret/);
    assert.match(changed((w) => (promoteStep(w).run = 'Connect-AzAccount -ServicePrincipal\n./scripts/promote.sh "${{ needs.course-gate.outputs.agent }}"\n')), /signs in from a script/);
  });

  test("the reviewer's bypasses: another version source, or a rebuild through uses or azd", () => {
    const sha = changed((w) => {
      promoteStep(w).run = './scripts/promote.sh "${{ github.sha }}"\n';
      w.jobs.promote.steps.push({ name: "Echo", run: 'echo "${{ needs.course-gate.outputs.agent }}"\n' });
    });
    assert.match(sha, /reads a version from somewhere other than the gate/);
    assert.match(sha, /use one deploy step/);
    assert.match(changed((w) => (promoteStep(w).run = './scripts/promote.sh "${{ inputs.version }}" # ${{ needs.course-gate.outputs.agent }}\n')), /reads a version from somewhere other than the gate/);
    assert.match(changed((w) => w.jobs.promote.steps.splice(2, 0, { uses: `docker/build-push-action@${"e".repeat(40)}` })), /docker\/build-push-action isn't allowed here/);
    assert.match(changed((w) => (promoteStep(w).run = 'npx azd deploy && ./scripts/promote.sh "${{ needs.course-gate.outputs.agent }}"\n')), /rebuilds or re-evaluates/);
  });

  test("no continue-on-error, a gate step that really writes the output, and a case-insensitive environment", () => {
    assert.match(changed((w) => (promoteStep(w)["continue-on-error"] = true)), /continue-on-error hides a failed deployment/);
    assert.match(changed((w) => (w.jobs.promote["continue-on-error"] = true)), /continue-on-error hides a failed deployment/);
    assert.match(changed((w) => (w.jobs["course-gate"].steps.find((s) => s.id === "evaluated")!.run = "echo hi\n")), /step evaluated must write agent=<name:version> to \$GITHUB_OUTPUT/);
    assert.equal(changed((w) => (w.jobs.promote.environment = "Production")), "");
  });
});
