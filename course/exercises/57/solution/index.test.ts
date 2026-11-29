import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { AGENT_MIN_LATENCY_MS, MAX_AGENT_STEPS, controlsFor, decide, type Action, type UseCase } from "./index.ts";

const flag: Action = { name: "flag_answer_for_review", sideEffects: true, reversible: true };
const refund: Action = { name: "issue_refund", sideEffects: true, reversible: false };
const faq: UseCase = { needsGeneratedAnswer: true, actions: [], openEndedSteps: false, fixedSteps: false, authenticated: true, latencyBudgetMs: 2000 };

describe("the simplest design that meets the need", () => {
  test("a page finder is search, not RAG", () => {
    const d = decide({ ...faq, needsGeneratedAnswer: false });
    assert.equal(d.recommendation, "search");
    assert.deepEqual(d.actions, []);
  });
  test("the Northbank FAQ answer is RAG, with citations and abstention", () => {
    const d = decide(faq);
    assert.equal(d.recommendation, "rag");
    assert.ok(d.controls.includes("cite evidence and abstain when it is missing"));
    assert.ok(d.controls.some((c) => c.startsWith("governed retrieval")));
  });
  test("fixed steps with an action are a workflow: code runs the steps", () => {
    const d = decide({ ...faq, actions: [flag], fixedSteps: true, latencyBudgetMs: 10_000 });
    assert.equal(d.recommendation, "workflow");
    assert.deepEqual(d.actions, ["flag_answer_for_review"]);
  });
  test("open-ended steps with tools are an agent, with a step cap", () => {
    const d = decide({ ...faq, actions: [flag], openEndedSteps: true, latencyBudgetMs: 15_000 });
    assert.equal(d.recommendation, "agent");
    assert.ok(d.controls.includes(`cap the loop at ${MAX_AGENT_STEPS} steps`));
    assert.ok(d.controls.includes("treat tool output and retrieved text as data, never as instructions"));
  });
  test("a tight latency budget rules out a planning loop", () => {
    const d = decide({ ...faq, actions: [flag], openEndedSteps: true, latencyBudgetMs: AGENT_MIN_LATENCY_MS - 1 });
    assert.equal(d.recommendation, "workflow");
    assert.match(d.reasons.join(" "), /no room for a planning loop/);
  });
});

describe("actions and authorization", () => {
  test("an anonymous caller gets no actions at all", () => {
    const d = decide({ ...faq, actions: [flag], authenticated: false });
    assert.equal(d.recommendation, "rag");
    assert.deepEqual(d.actions, []);
    assert.match(d.reasons[0], /authenticated user/);
  });
  test("every action is authorized per user and audited; side effects need confirmation", () => {
    assert.deepEqual(controlsFor([flag]), [
      "authorize flag_answer_for_review on the server for each user",
      "require the user's confirmation before flag_answer_for_review",
      "write an audit record for every tool call, allowed or denied",
    ]);
  });
  test("an irreversible action also needs human approval", () => {
    assert.ok(controlsFor([refund]).includes("require human approval before issue_refund"));
  });
  test("no actions, no action controls", () => {
    assert.deepEqual(controlsFor([]), []);
  });
  test("a non-positive latency budget is refused", () => {
    assert.throws(() => decide({ ...faq, latencyBudgetMs: 0 }), RangeError);
  });
});
