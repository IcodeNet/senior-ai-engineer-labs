import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { datasetFile, foundryDataset, qualityGateWorkflow, workflowProblems, type Workflow, type WorkflowOptions } from "./index.ts";

const DATASET = foundryDataset("northbank-heldout-v3", ["builtin.groundedness"], [{ query: "Is there a fee for an unarranged overdraft?", ground_truth: "No." }]);
const sha = (c: string) => c.repeat(40);
const OPTIONS: WorkflowOptions = {
  pins: { checkout: sha("a"), setupNode: sha("b"), azureLogin: sha("c"), evals: sha("d") },
  dataPath: "eval/northbank-heldout-v3.json",
  datasetSha256: datasetFile(DATASET).sha256,
  candidateAgent: "northbank-faq:8",
  baselineAgent: "northbank-faq:7",
  deployment: "gpt-5-mini",
};
const evalWith = (w: Workflow) => w.jobs["foundry-eval"].steps.find((s) => s.with && "deployment-name" in s.with)!.with!;

describe("a value checked against a pattern keeps its ${{ }}", () => {
  test("the generated workflow passes, including data-path's ${{ github.workspace }}", () => {
    assert.deepEqual(workflowProblems(qualityGateWorkflow(OPTIONS), DATASET), []);
  });

  test("an expression where the template expects a literal is refused, however it is spaced", () => {
    const cases: [string, string][] = [
      ["deployment-name", "${{ github.head_ref }}"],
      ["deployment-name", "${{ vars.X }}"],
      ["deployment-name", "${{vars.MODEL}}"],
      ["deployment-name", "  ${{  inputs.model  }}  "],
      ["baseline-agent-id", "${{ vars.BASELINE }}"],
      ["agent-ids", "${{ inputs.agents }}"],
    ];
    for (const [key, value] of cases) {
      const w = qualityGateWorkflow(OPTIONS);
      evalWith(w)[key] = value;
      const problems = workflowProblems(w, DATASET).join("\n");
      assert.match(problems, new RegExp(key), `${key}: ${value}`);
    }
  });

  test("whitespace inside a literal that matches the pattern is still tolerated at the ends", () => {
    const w = qualityGateWorkflow(OPTIONS);
    evalWith(w)["deployment-name"] = "  gpt-5-mini ";
    assert.deepEqual(workflowProblems(w, DATASET), []);
  });
});
