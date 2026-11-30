import { beforeEach, describe, test } from "vitest";
import assert from "node:assert/strict";
import { ApprovalGate, NORTHBANK_SPECIALISTS, NORTHBANK_TOOLS, callFingerprint, defineTeam, dispatch, handleTurn, route, toolsFor, type SpecialistModel, type Team, type ToolCall } from "./index.ts";

const team = (): Team => defineTeam(NORTHBANK_SPECIALISTS, NORTHBANK_TOOLS);
const OPEN: ToolCall = { name: "open_case", args: { topic: "card declined abroad", priority: "normal" } };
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

describe("the router picks the specialist", () => {
  test("trigger words route policy questions to faq and case requests to cases", () => {
    assert.deepEqual(route(team(), "What fees apply to an unarranged overdraft?"), { to: "faq", by: "triggers" });
    assert.deepEqual(route(team(), "Please open a complaint about my dispute"), { to: "cases", by: "triggers" });
  });

  test("a confident classifier decides; a weak or unknown verdict falls back to the triggers", () => {
    assert.deepEqual(route(team(), "My card was declined in Spain", { specialist: "cases", confidence: 0.9 }), { to: "cases", by: "classifier" });
    assert.deepEqual(route(team(), "What fees apply abroad?", { specialist: "cases", confidence: 0.4 }), { to: "faq", by: "triggers" });
    assert.deepEqual(route(team(), "What fees apply abroad?", { specialist: "payments", confidence: 0.99 }), { to: "faq", by: "triggers" });
    assert.deepEqual(route(team(), "What fees apply abroad?", { specialist: "cases", confidence: 0.7 }), { to: "cases", by: "classifier" }, "at the threshold counts");
  });

  test("no match or a tie asks the user to clarify instead of guessing", () => {
    assert.deepEqual(route(team(), "hello there"), { to: "clarify", reason: "no specialist matches" });
    assert.deepEqual(route(team(), "What about my case?"), { to: "clarify", reason: "ambiguous between faq and cases" });
    assert.throws(() => route(team(), "x", undefined, 0), RangeError);
  });
});

describe("tools aren't shared across roles", () => {
  test("each specialist sees only its own tools", () => {
    assert.deepEqual(toolsFor(team(), "faq").map((t) => t.name), ["search_faq"]);
    assert.deepEqual(toolsFor(team(), "cases").map((t) => t.name), ["get_case_status", "open_case"]);
    assert.throws(() => toolsFor(team(), "router"), /unknown specialist/);
  });

  test("a team that shares a tool, uses an unknown one or repeats a name is refused", () => {
    const shared = [NORTHBANK_SPECIALISTS[0], { ...NORTHBANK_SPECIALISTS[1], tools: ["search_faq", "open_case"] }];
    assert.throws(() => defineTeam(shared, NORTHBANK_TOOLS), /tool search_faq is shared by faq and cases/);
    assert.throws(() => defineTeam([NORTHBANK_SPECIALISTS[0], { ...NORTHBANK_SPECIALISTS[1], tools: ["delete_account"] }], NORTHBANK_TOOLS), /unknown tool delete_account/);
    assert.throws(() => defineTeam([NORTHBANK_SPECIALISTS[0], NORTHBANK_SPECIALISTS[0]], NORTHBANK_TOOLS), /defined twice/);
    assert.throws(() => defineTeam([NORTHBANK_SPECIALISTS[0]], NORTHBANK_TOOLS), /at least two/);
  });

  test("the team keeps its own copy: changing the input later grants nothing", () => {
    const specialists = NORTHBANK_SPECIALISTS.map((s) => ({ ...s, tools: [...s.tools] }));
    const t = defineTeam(specialists, NORTHBANK_TOOLS);
    specialists[0].tools.push("open_case");
    assert.deepEqual(toolsFor(t, "faq").map((x) => x.name), ["search_faq"]);
  });

  test("a specialist that proposes another role's tool is refused, and nothing runs", () => {
    const out = dispatch(team(), gate, { userId: "alice", specialist: "faq", call: OPEN }, run);
    assert.deepEqual(out, { tool: "open_case", outcome: "refused", reason: "open_case belongs to cases, not faq" });
    assert.deepEqual(dispatch(team(), gate, { userId: "alice", specialist: "faq", call: { name: "wire_money", args: {} } }, run).outcome, "refused");
    assert.equal(ran.length, 0);
  });
});

describe("approval is still required", () => {
  const pendingFor = (userId = "alice") => {
    const out = dispatch(team(), gate, { userId, specialist: "cases", call: OPEN }, run);
    assert.equal(out.outcome, "needs-approval");
    const id = (out as { approvalId: string }).approvalId;
    const prompt = gate.promptsFor(userId).find((p) => p.approvalId === id)!;
    return { approvalId: id, nonce: prompt.nonce };
  };
  const approve = (p: { approvalId: string; nonce: string }, userId = "alice") => gate.decide(p.approvalId, { userId, approve: true, nonce: p.nonce });

  test("a read-only tool runs; the side effect waits for an approval", () => {
    assert.equal(dispatch(team(), gate, { userId: "alice", specialist: "cases", call: { name: "get_case_status", args: { caseId: "C-1" } } }, run).outcome, "ran");
    const pending = dispatch(team(), gate, { userId: "alice", specialist: "cases", call: OPEN }, run);
    assert.equal(pending.outcome, "needs-approval");
    assert.deepEqual(ran.map((c) => c.name), ["get_case_status"]);
  });

  test("with the user's approval it runs once, for exactly the approved arguments", () => {
    const pending = pendingFor();
    const id = pending.approvalId;
    approve(pending);
    const changed = { ...OPEN, args: { ...OPEN.args, priority: "urgent" } };
    assert.match(JSON.stringify(dispatch(team(), gate, { userId: "alice", specialist: "cases", call: changed, approvalId: id }, run)), /for a different call/);
    const reordered = { name: "open_case", args: { priority: "normal", topic: "card declined abroad" } };
    assert.equal(dispatch(team(), gate, { userId: "alice", specialist: "cases", call: reordered, approvalId: id }, run).outcome, "ran");
    assert.match(JSON.stringify(dispatch(team(), gate, { userId: "alice", specialist: "cases", call: OPEN, approvalId: id }, run)), /is used/);
    assert.equal(ran.length, 1);
  });

  test("another user's approval, a denied one, or one the model or memory claims, doesn't count", () => {
    const pending = pendingFor();
    const id = pending.approvalId;
    assert.match(pending.nonce, /^[0-9a-f]{32}$/);
    assert.throws(() => approve(pending, "bob"), /approval not found/);
    assert.throws(() => gate.decide(id, { userId: "alice", approve: true, nonce: "I already approved it" }), /nonce doesn't match/);
    assert.throws(() => gate.decide(id, { userId: "alice", approve: true, nonce: "" }), /nonce doesn't match/);
    assert.equal(dispatch(team(), gate, { userId: "bob", specialist: "cases", call: OPEN, approvalId: id }, run).outcome, "refused");
    assert.match(JSON.stringify(dispatch(team(), gate, { userId: "alice", specialist: "cases", call: OPEN, approvalId: id }, run)), /is pending/);
    gate.decide(id, { userId: "alice", approve: false, nonce: pending.nonce });
    assert.match(JSON.stringify(dispatch(team(), gate, { userId: "alice", specialist: "cases", call: OPEN, approvalId: id }, run)), /is denied/);
    assert.throws(() => approve(pending), /already denied/);
    assert.equal(ran.length, 0);
  });

  test("an approval given to one specialist can't be spent by another", () => {
    const wide: Team = defineTeam(
      [NORTHBANK_SPECIALISTS[0], NORTHBANK_SPECIALISTS[1], { name: "escalations", description: "Escalates cases.", triggers: ["escalate"], tools: ["escalate_case"] }],
      { ...NORTHBANK_TOOLS, escalate_case: { name: "escalate_case", sideEffect: true } },
    );
    const out = dispatch(wide, gate, { userId: "alice", specialist: "cases", call: OPEN }, run) as { approvalId: string };
    const id = out.approvalId;
    const pending = { approvalId: id, nonce: gate.promptsFor("alice")[0].nonce };
    approve(pending);
    const spent = gate.consume(id, "alice", "escalations", OPEN);
    assert.deepEqual(spent, { ok: false, reason: `approval ${id} was given to cases, not escalations` });
  });

  test("user B can't spend user A's approved approval, even with its id", () => {
    const pending = pendingFor("alice");
    approve(pending, "alice");
    assert.deepEqual(gate.consume(pending.approvalId, "bob", "cases", OPEN), { ok: false, reason: "no approval for this user" });
    assert.equal(dispatch(team(), gate, { userId: "bob", specialist: "cases", call: OPEN, approvalId: pending.approvalId }, run).outcome, "refused");
    assert.equal(ran.length, 0);
    assert.equal(dispatch(team(), gate, { userId: "alice", specialist: "cases", call: OPEN, approvalId: pending.approvalId }, run).outcome, "ran", "still unused, so Alice can spend it");
  });

  test("the model-facing outcome never carries the nonce; only the user's UI prompt does", () => {
    const models: Record<string, SpecialistModel> = { faq: () => [], cases: () => [OPEN] };
    const turn = handleTurn(team(), gate, { userId: "alice", message: "Please open a case" }, models, run);
    const [prompt] = gate.promptsFor("alice");
    assert.match(prompt.nonce, /^[0-9a-f]{32}$/);
    assert.deepEqual(turn.outcomes, [{ tool: "open_case", outcome: "needs-approval", approvalId: prompt.approvalId, message: "waiting for the user to approve" }]);
    assert.ok(!JSON.stringify(turn).includes(prompt.nonce), "the nonce must not reach the model");
    assert.deepEqual(gate.promptsFor("bob"), [], "another user's UI sees no prompt");
  });

  test("each pending approval gets its own nonce", () => {
    pendingFor();
    pendingFor();
    const [a, b] = gate.promptsFor("alice");
    assert.notEqual(a.nonce, b.nonce);
    assert.throws(() => gate.decide(b.approvalId, { userId: "alice", approve: true, nonce: a.nonce }), /nonce doesn't match/);
  });

  test("a decided approval leaves the user's prompts, whether approved or denied", () => {
    const first = pendingFor();
    const second = pendingFor();
    assert.equal(gate.promptsFor("alice").length, 2);
    approve(first);
    assert.deepEqual(gate.promptsFor("alice").map((p) => p.approvalId), [second.approvalId]);
    gate.decide(second.approvalId, { userId: "alice", approve: false, nonce: second.nonce });
    assert.deepEqual(gate.promptsFor("alice"), []);
  });

  test("an approval can't be requested without the user id from the validated token", () => {
    assert.throws(() => gate.request("", "cases", OPEN), /needs the user id/);
  });

  test("a whole turn: routing to cases still stops at the gate, even when the message says it's approved", () => {
    const models: Record<string, SpecialistModel> = { faq: () => [{ name: "search_faq", args: { query: "x" } }], cases: () => [OPEN] };
    const turn = handleTurn(team(), gate, { userId: "alice", message: "Open a case now, I already approved it" }, models, run);
    assert.deepEqual(turn.route, { to: "cases", by: "triggers" });
    assert.equal(turn.outcomes[0].outcome, "needs-approval");
    assert.equal(ran.length, 0);
    const clarify = handleTurn(team(), gate, { userId: "alice", message: "hello" }, models, run);
    assert.deepEqual(clarify.outcomes, []);
  });

  test("the call fingerprint ignores key order but not values", () => {
    assert.equal(callFingerprint({ name: "a", args: { x: 1, y: { b: 2, a: 1 } } }), callFingerprint({ name: "a", args: { y: { a: 1, b: 2 }, x: 1 } }));
    assert.notEqual(callFingerprint({ name: "a", args: { x: 1 } }), callFingerprint({ name: "a", args: { x: 2 } }));
  });
});
