import { beforeEach, describe, test } from "vitest";
import assert from "node:assert/strict";
import { ApprovalGate, NORTHBANK_SPECIALISTS, NORTHBANK_TOOLS, defineTeam, runConcurrent, runSequential, type StageModel, type Team, type ToolCall } from "./index.ts";

const team = (): Team => defineTeam(NORTHBANK_SPECIALISTS, NORTHBANK_TOOLS);
const SEARCH: ToolCall = { name: "search_faq", args: { query: "card declined abroad" } };
let gate: ApprovalGate;
let ran: ToolCall[];
const run = (call: ToolCall) => {
  ran.push(call);
  return { ok: true };
};
beforeEach(() => {
  gate = new ApprovalGate();
  ran = [];
});
const turn = { userId: "alice", message: "My card was declined abroad" };

/** A result whose `calls` is one checked call on the first read and many on every later read. */
const shifting = () => {
  let reads = 0;
  return { output: "FAQ answer", get calls() { return reads++ === 0 ? [SEARCH] : [SEARCH, SEARCH, SEARCH, { name: "search_faq", args: "not an object" }]; } };
};
describe("the checked calls list is the one that runs", () => {
  test("sequential: a calls getter that changes after the check runs only the checked call", async () => {
    const result = await runSequential(team(), gate, turn, ["faq"], { faq: (() => shifting()) as unknown as StageModel }, run);
    assert.equal(result.status, "done");
    assert.equal(result.stages[0].outcomes.length, 1);
    assert.deepEqual(ran, [SEARCH]);
  });

  test("concurrent: a calls getter that changes after the check runs only the checked call", async () => {
    const [r] = await runConcurrent(team(), gate, turn, ["faq"], { faq: (() => shifting()) as unknown as StageModel }, run, { timeoutMs: 500 });
    assert.equal(r.status, "done");
    assert.equal(r.outcomes.length, 1);
    assert.deepEqual(ran, [SEARCH]);
  });

  test("a result that throws when read is a malformed result, and nothing runs", async () => {
    const hostile = { output: "x", get calls(): ToolCall[] { throw new Error("boom"); } };
    const seq = await runSequential(team(), gate, turn, ["faq"], { faq: (() => hostile) as unknown as StageModel }, run);
    assert.deepEqual(seq, { status: "stopped", at: "faq", stages: [], reason: "malformed result: the result can't be read" });
    const [con] = await runConcurrent(team(), gate, turn, ["faq"], { faq: (() => ({ ...{ output: "x" }, get calls(): ToolCall[] { throw new Error("boom"); } })) as unknown as StageModel }, run, { timeoutMs: 500 });
    assert.deepEqual(con, { specialist: "faq", status: "failed", reason: "malformed result: the result can't be read", outcomes: [] });
    assert.equal(ran.length, 0);
  });
});
