import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { type Span, type Tracer } from "./tracing.ts";

/* Step 10.5: a router in front of two specialist agents, with one approval gate that every side effect goes through. */

export interface ToolSpec {
  name: string;
  /** A side effect changes something outside the conversation; it always needs the user's approval. */
  sideEffect: boolean;
}
export interface Specialist {
  name: string;
  description: string;
  /** Words that point a message at this specialist when no classifier is confident. */
  triggers: string[];
  tools: string[];
}
export interface Team {
  specialists: Specialist[];
  catalog: Record<string, ToolSpec>;
}
export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

/** The Northbank team: an FAQ specialist that only reads, and a cases specialist with the one side effect. Provided. */
export const NORTHBANK_TOOLS: Record<string, ToolSpec> = {
  search_faq: { name: "search_faq", sideEffect: false },
  get_case_status: { name: "get_case_status", sideEffect: false },
  open_case: { name: "open_case", sideEffect: true },
};
export const NORTHBANK_SPECIALISTS: Specialist[] = [
  { name: "faq", description: "Answers product and policy questions from the approved FAQ.", triggers: ["fee", "fees", "how", "what", "overdraft", "card", "abroad", "limit"], tools: ["search_faq"] },
  { name: "cases", description: "Looks up and opens support cases for the signed-in customer.", triggers: ["case", "complaint", "ticket", "dispute", "status", "open"], tools: ["get_case_status", "open_case"] },
];

/**
 * Check a team before it runs. Every tool exists in the catalog, no tool belongs to two roles, names are unique, and
 * the team keeps its own copies, so changing the input later changes nothing.
 */
export function defineTeam(specialists: Specialist[], catalog: Record<string, ToolSpec>): Team {
  if (specialists.length < 2) throw new Error("a router needs at least two specialists");
  const names = new Set<string>();
  const owner = new Map<string, string>();
  for (const s of specialists) {
    if (!/^[a-z][a-z0-9-]*$/.test(s.name)) throw new Error(`specialist name ${s.name} must be lower-case`);
    if (names.has(s.name)) throw new Error(`specialist ${s.name} is defined twice`);
    names.add(s.name);
    if (s.tools.length === 0) throw new Error(`specialist ${s.name} has no tools`);
    for (const tool of s.tools) {
      if (!catalog[tool]) throw new Error(`specialist ${s.name} uses unknown tool ${tool}`);
      const other = owner.get(tool);
      if (other) throw new Error(`tool ${tool} is shared by ${other} and ${s.name}: give each role its own tools`);
      owner.set(tool, s.name);
    }
  }
  return {
    specialists: specialists.map((s) => Object.freeze({ ...s, triggers: [...s.triggers], tools: Object.freeze([...s.tools]) as string[] })),
    catalog: Object.fromEntries(Object.entries(catalog).map(([k, v]) => [k, Object.freeze({ ...v })])),
  };
}

/** The tools one specialist may see, as a copy. Nobody else's tools appear in its definition. */
export function toolsFor(team: Team, specialist: string): ToolSpec[] {
  const s = team.specialists.find((x) => x.name === specialist);
  if (!s) throw new Error(`unknown specialist ${specialist}`);
  return s.tools.map((t) => ({ ...team.catalog[t] }));
}

export type Route = { to: string; by: "classifier" | "triggers" } | { to: "clarify"; reason: string };
export interface ClassifierVerdict {
  specialist: string;
  confidence: number;
}

/**
 * Pick a specialist for one message. A classifier (a small model) is trusted only for a known specialist at or above
 * the threshold. Otherwise trigger words decide, and a tie or no match asks the user to clarify instead of guessing.
 */
export function route(team: Team, message: string, classifier?: ClassifierVerdict, threshold = 0.7): Route {
  if (!(threshold > 0 && threshold <= 1)) throw new RangeError("threshold must be in (0, 1]");
  if (classifier && classifier.confidence >= threshold && team.specialists.some((s) => s.name === classifier.specialist)) return { to: classifier.specialist, by: "classifier" };
  const words = new Set(message.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const scores = team.specialists.map((s) => ({ name: s.name, score: s.triggers.filter((t) => words.has(t)).length })).sort((a, b) => b.score - a.score);
  if (scores[0].score === 0) return { to: "clarify", reason: "no specialist matches" };
  if (scores[1].score === scores[0].score) return { to: "clarify", reason: `ambiguous between ${scores[0].name} and ${scores[1].name}` };
  return { to: scores[0].name, by: "triggers" };
}

/** A stable fingerprint of a call: the approval is for these exact arguments. */
export function callFingerprint(call: ToolCall): string {
  const canonical = (v: unknown): unknown => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])])) : Array.isArray(v) ? v.map(canonical) : v);
  return createHash("sha256").update(JSON.stringify([call.name, canonical(call.args)])).digest("hex");
}

export interface Approval {
  id: string;
  userId: string;
  specialist: string;
  tool: string;
  fingerprint: string;
  /** Issued with the pending approval and shown only to the UI; the Approve or Deny request must echo it. */
  nonce: string;
  state: "pending" | "approved" | "used" | "denied";
}

/**
 * One approval gate shared by every specialist. A side effect runs only with an approval for this user, this
 * specialist, this tool and these arguments, given by the user in a request of their own, and used once.
 */
/** What the UI shows for a pending approval. It carries the nonce, so it never goes into the model's context. */
export interface ApprovalPrompt {
  approvalId: string;
  specialist: string;
  tool: string;
  nonce: string;
}

export class ApprovalGate {
  #approvals = new Map<string, Approval>();
  #next = 1;

  request(userId: string, specialist: string, call: ToolCall): Approval {
    if (!userId) throw new Error("an approval needs the user id from the validated token");
    const approval: Approval = { id: `ap-${this.#next++}`, userId, specialist, tool: call.name, fingerprint: callFingerprint(call), nonce: randomBytes(16).toString("hex"), state: "pending" };
    this.#approvals.set(approval.id, approval);
    return { ...approval };
  }

  /**
   * The user's answer. The authenticated Approve or Deny endpoint calls this with the user id from the validated token and
   * the nonce issued with the pending approval, which only the UI saw. Model or memory text can't produce either.
   */
  decide(id: string, decision: { userId: string; approve: boolean; nonce: string }): Approval {
    const a = this.#approvals.get(id);
    if (!a || a.userId !== decision.userId) throw new Error("approval not found");
    const given = Buffer.from(String(decision.nonce ?? ""));
    const issued = Buffer.from(a.nonce);
    if (given.length !== issued.length || !timingSafeEqual(given, issued)) throw new Error("the nonce doesn't match: only the Approve or Deny request the UI sends can decide an approval");
    if (a.state !== "pending") throw new Error(`approval ${id} is already ${a.state}`);
    a.state = decision.approve ? "approved" : "denied";
    return { ...a };
  }

  /** The pending approvals the UI shows this user, from its authenticated endpoint. Each one carries its nonce. */
  promptsFor(userId: string): ApprovalPrompt[] {
    return [...this.#approvals.values()].filter((a) => a.userId === userId && a.state === "pending").map((a) => ({ approvalId: a.id, specialist: a.specialist, tool: a.tool, nonce: a.nonce }));
  }

  /** Spend an approval on the call it was given for. Anything else, or a second use, is refused. */
  consume(id: string | undefined, userId: string, specialist: string, call: ToolCall): { ok: boolean; reason: string } {
    const a = id ? this.#approvals.get(id) : undefined;
    if (!a || a.userId !== userId) return { ok: false, reason: "no approval for this user" };
    if (a.state !== "approved") return { ok: false, reason: `approval ${a.id} is ${a.state}` };
    if (a.specialist !== specialist) return { ok: false, reason: `approval ${a.id} was given to ${a.specialist}, not ${specialist}` };
    if (a.tool !== call.name || a.fingerprint !== callFingerprint(call)) return { ok: false, reason: `approval ${a.id} is for a different call` };
    a.state = "used";
    return { ok: true, reason: "approved by the user" };
  }
}

export type Outcome = { tool: string; outcome: "ran"; result: unknown } | { tool: string; outcome: "needs-approval"; approvalId: string; message: "waiting for the user to approve" } | { tool: string; outcome: "refused"; reason: string };

/**
 * Run one tool call that a specialist proposes. Its own tools only; read-only tools run; a side effect runs only through
 * the shared gate, and without an approval it returns a pending approval for the UI to show.
 */
export function dispatch(
  team: Team,
  gate: ApprovalGate,
  input: { userId: string; specialist: string; call: ToolCall; approvalId?: string },
  run: (call: ToolCall) => unknown,
): Outcome {
  // Read the proposed call once, into a copy: every check, the report and the executor use the same name and arguments,
  // so a getter or a later change to the model's object can't show the gate one call and the executor another.
  let call: ToolCall;
  try {
    const proposed = input.call as unknown;
    if (!proposed || typeof proposed !== "object") throw new Error("not an object");
    const { name, args } = proposed as ToolCall;
    if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("args is not an object");
    call = { name: String(name), args: structuredClone(args) };
  } catch {
    return { tool: "(invalid)", outcome: "refused", reason: "the call can't be read or copied" };
  }
  const s = team.specialists.find((x) => x.name === input.specialist);
  if (!s) return { tool: call.name, outcome: "refused", reason: `unknown specialist ${input.specialist}` };
  if (!s.tools.includes(call.name)) {
    const owner = team.specialists.find((x) => x.tools.includes(call.name));
    return { tool: call.name, outcome: "refused", reason: owner ? `${call.name} belongs to ${owner.name}, not ${s.name}` : `${call.name} is not a tool` };
  }
  if (team.catalog[call.name].sideEffect) {
    if (input.approvalId === undefined) {
      const pending = gate.request(input.userId, s.name, call);
      // The model sees only that the call waits; the nonce reaches the user through gate.promptsFor, never this result.
      return { tool: call.name, outcome: "needs-approval", approvalId: pending.id, message: "waiting for the user to approve" };
    }
    const spent = gate.consume(input.approvalId, input.userId, s.name, call);
    if (!spent.ok) return { tool: call.name, outcome: "refused", reason: spent.reason };
  }
  return { tool: call.name, outcome: "ran", result: run(call) };
}

export type SpecialistModel = (specialist: Specialist, message: string) => ToolCall[];

/**
 * One turn: route the message, let the chosen specialist propose tool calls, and dispatch each through the gate. The
 * router itself never calls tools, and a clarify route calls nothing.
 */
export function handleTurn(
  team: Team,
  gate: ApprovalGate,
  turn: { userId: string; message: string; classifier?: ClassifierVerdict; approvalId?: string },
  models: Record<string, SpecialistModel>,
  run: (call: ToolCall) => unknown,
): { route: Route; outcomes: Outcome[] } {
  const r = route(team, turn.message, turn.classifier);
  if (r.to === "clarify") return { route: r, outcomes: [] };
  const specialist = team.specialists.find((s) => s.name === r.to)!;
  const model = models[specialist.name];
  if (!model) throw new Error(`no model for ${specialist.name}`);
  const outcomes = model(specialist, turn.message).map((call) => dispatch(team, gate, { userId: turn.userId, specialist: specialist.name, call, approvalId: turn.approvalId }, run));
  return { route: r, outcomes };
}

/* Orchestrations over the same team and the same gate: a fixed pipeline (sequential) and a fan-out with a merge (concurrent). */

/** What one specialist produces in an orchestration: the tool calls it proposes and the text it passes on. */
export interface StageResult {
  calls: ToolCall[];
  output: string;
}
/** The input a specialist sees: the user's message and, in a pipeline, the earlier specialists' outputs as data. */
export interface StageInput {
  message: string;
  previous: { specialist: string; output: string }[];
}
export type StageModel = (specialist: Specialist, input: StageInput, signal: AbortSignal) => StageResult | Promise<StageResult>;
export interface OrchestrationTurn {
  userId: string;
  message: string;
  /** Approval ids the user's UI sent back, one per specialist. Text from a model never fills this. */
  approvals?: Record<string, string>;
}

/** Check a list of participants: known, unique, each with its own model. Lookups use Object.hasOwn, so "__proto__" or "constructor" never resolve. */
function participantsFor(team: Team, names: string[], models: Record<string, StageModel>): Specialist[] {
  if (names.length === 0) throw new Error("an orchestration needs at least one specialist");
  const seen = new Set<string>();
  return names.map((name) => {
    if (seen.has(name)) throw new Error(`specialist ${name} is listed twice`);
    seen.add(name);
    const s = team.specialists.find((x) => x.name === name);
    if (!s) throw new Error(`unknown specialist ${name}`);
    if (!Object.hasOwn(models, name) || typeof models[name] !== "function") throw new Error(`no model for ${name}`);
    return s;
  });
}

/**
 * A specialist's result, checked: `output` and `calls` are read once, the calls list is copied once, and that copy is
 * what gets checked and then dispatched, so a getter or a later change to the model's object can't add or swap calls
 * after the check. A result that can't be read or has the wrong shape gives the problem instead.
 */
function checkResult(result: unknown): { output: string; calls: ToolCall[] } | { problem: string } {
  try {
    if (!result || typeof result !== "object") return { problem: "the result is not an object" };
    const { calls, output } = result as StageResult;
    if (typeof output !== "string") return { problem: "output is not a string" };
    if (!Array.isArray(calls)) return { problem: "calls is not a list" };
    const snapshot: unknown[] = Array.from(calls);
    for (const [i, call] of snapshot.entries()) {
      if (!call || typeof call !== "object") return { problem: `calls[${i}] is not an object` };
      const { name, args } = call as ToolCall;
      if (typeof name !== "string") return { problem: `calls[${i}].name is not a string` };
      if (!args || typeof args !== "object" || Array.isArray(args)) return { problem: `calls[${i}].args is not an object` };
    }
    return { output, calls: snapshot as ToolCall[] };
  } catch {
    return { problem: "the result can't be read" };
  }
}

const approvalFor = (turn: OrchestrationTurn, specialist: string): string | undefined => (turn.approvals && Object.hasOwn(turn.approvals, specialist) ? turn.approvals[specialist] : undefined);

/** Dispatch one specialist's calls, in order, through the shared gate. */
function dispatchAll(team: Team, gate: ApprovalGate, turn: OrchestrationTurn, specialist: string, calls: ToolCall[], run: (call: ToolCall) => unknown): Outcome[] {
  return calls.map((call) => dispatch(team, gate, { userId: turn.userId, specialist, call, approvalId: approvalFor(turn, specialist) }, run));
}

export interface SequentialStage {
  specialist: string;
  output: string;
  outcomes: Outcome[];
}
export type SequentialResult = { status: "done"; stages: SequentialStage[] } | { status: "paused" | "stopped"; at: string; stages: SequentialStage[]; reason?: string };

/**
 * Sequential orchestration: run the specialists in the pipeline's order, each seeing the message and the earlier outputs.
 * Every call goes through dispatch and the shared gate. A side effect that waits for approval pauses the pipeline, and a
 * refused call stops it, and so does a malformed result, before any of its calls run, so no later stage builds on an
 * incomplete step.
 */
export async function runSequential(
  team: Team,
  gate: ApprovalGate,
  turn: OrchestrationTurn,
  pipeline: string[],
  models: Record<string, StageModel>,
  run: (call: ToolCall) => unknown,
): Promise<SequentialResult> {
  const stages: SequentialStage[] = [];
  for (const s of participantsFor(team, pipeline, models)) {
    const previous = stages.map((x) => ({ specialist: x.specialist, output: x.output }));
    const result = await models[s.name](s, { message: turn.message, previous }, new AbortController().signal);
    const checked = checkResult(result);
    if ("problem" in checked) return { status: "stopped", at: s.name, stages, reason: `malformed result: ${checked.problem}` };
    const outcomes = dispatchAll(team, gate, turn, s.name, checked.calls, run);
    stages.push({ specialist: s.name, output: checked.output, outcomes });
    if (outcomes.some((o) => o.outcome === "refused")) return { status: "stopped", at: s.name, stages };
    if (outcomes.some((o) => o.outcome === "needs-approval")) return { status: "paused", at: s.name, stages };
  }
  return { status: "done", stages };
}

export type ConcurrentResult =
  | { specialist: string; status: "done"; output: string; outcomes: Outcome[] }
  | { specialist: string; status: "timed-out" | "failed"; reason: string; outcomes: [] };

/**
 * Concurrent orchestration: every participant works on the same message at once, without seeing the others. Each one has
 * the same time limit; a participant that misses it is aborted and its calls are never dispatched, and one that throws is
 * reported as failed while the others continue, as is one whose result is malformed. Every result is checked before any
 * call is dispatched. The merge is in the participants' order, not the order they finish, and
 * the calls are dispatched through the shared gate in that same order, so ids, side effects and results are reproducible.
 */
export async function runConcurrent(
  team: Team,
  gate: ApprovalGate,
  turn: OrchestrationTurn,
  participants: string[],
  models: Record<string, StageModel>,
  run: (call: ToolCall) => unknown,
  options: { timeoutMs: number },
): Promise<ConcurrentResult[]> {
  if (!(Number.isInteger(options.timeoutMs) && options.timeoutMs > 0)) throw new RangeError("timeoutMs must be a positive integer");
  const members = participantsFor(team, participants, models);
  type Settled = { ok: true; result: StageResult } | { ok: false; status: "timed-out" | "failed"; reason: string };
  const settled = await Promise.all(
    members.map(async (s): Promise<Settled> => {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<Settled>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve({ ok: false, status: "timed-out", reason: `no answer within ${options.timeoutMs} ms` });
        }, options.timeoutMs);
      });
      const work = (async (): Promise<Settled> => {
        try {
          return { ok: true, result: await models[s.name](s, { message: turn.message, previous: [] }, controller.signal) };
        } catch (error) {
          return { ok: false, status: "failed", reason: error instanceof Error ? error.message : String(error) };
        }
      })();
      try {
        return await Promise.race([work, timeout]);
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  // Check every result before dispatching any, so one malformed participant can't leave a half-reported run.
  type Checked = { ok: true; output: string; calls: ToolCall[] } | { ok: false; status: "timed-out" | "failed"; reason: string };
  const checked = settled.map((r): Checked => {
    if (!r.ok) return r;
    const c = checkResult(r.result);
    return "problem" in c ? { ok: false, status: "failed", reason: `malformed result: ${c.problem}` } : { ok: true, output: c.output, calls: c.calls };
  });
  return members.map((s, i): ConcurrentResult => {
    const r = checked[i];
    if (!r.ok) return { specialist: s.name, status: r.status, reason: r.reason, outcomes: [] };
    return { specialist: s.name, status: "done", output: r.output, outcomes: dispatchAll(team, gate, turn, s.name, r.calls, run) };
  });
}

/* ── Tracing a turn and analysing its failures: A2.7's spans around the router, the specialist and every tool call ── */

/** Why a turn, or one tool call in it, didn't do what was asked. Each reason belongs to one stage. */
export const FAILURE_STAGES = {
  "invalid-turn": "route",
  "clarify-no-match": "route",
  "clarify-ambiguous": "route",
  "no-model": "model",
  "model-error": "model",
  "invalid-model-output": "model",
  "invalid-call": "tool",
  "unknown-tool": "tool",
  "tool-not-allowed": "tool",
  "tool-error": "tool",
  "approval-refused": "approval",
} as const;
export type FailureReason = keyof typeof FAILURE_STAGES;
export type FailureStage = (typeof FAILURE_STAGES)[FailureReason];
export const FAILURE_REASONS = Object.keys(FAILURE_STAGES) as FailureReason[];

/**
 * Every attribute a turn span may carry. None holds message text, tool arguments, results or user ids: agent and tool names
 * come from the team's own definition, and every other value is a number or one of a fixed set of words.
 */
export const TURN_SPAN_ATTRIBUTES = ["gen_ai.operation.name", "gen_ai.agent.name", "gen_ai.tool.name", "northbank.route", "northbank.tool_calls", "northbank.tool.outcome", "northbank.failure_reason"] as const;
/** The most tool calls one turn may propose. A longer list is refused whole, and none of it runs. */
export const MAX_TOOL_CALLS = 8;

export interface TracedTurn {
  route: Route | null;
  outcomes: Outcome[];
  /** The first failure in the turn, or null when every call ran or is waiting for approval. */
  failure: FailureReason | null;
  traceId: string | null;
}

/** An error with a fixed name, so error.type on a span is one of these words and never text from a model or a tool. */
function spanError(name: "ModelError" | "ToolError" | "TurnError"): Error {
  const error = new Error(name);
  error.name = name;
  return error;
}

/**
 * One routed turn, traced. The root span is `invoke_agent <specialist>` (or `invoke_agent router` when no specialist is
 * chosen), and each proposed call gets a child span `execute_tool <tool>`. The turn reads its input once, refuses what it
 * can't read, never throws, and stops at the first tool that throws, so no later call runs after a failure.
 */
export function tracedTurn(
  team: Team,
  gate: ApprovalGate,
  turn: { userId: string; message: string; classifier?: ClassifierVerdict; approvalId?: string },
  models: Record<string, SpecialistModel>,
  run: (call: ToolCall) => unknown,
  tracer: Tracer,
): TracedTurn {
  const outcomes: Outcome[] = [];
  let failure: FailureReason | null = null;
  const fail = (reason: FailureReason) => (failure ??= reason);
  let root: Span | undefined;
  const open = (agent: string, routeKind: string) => {
    root = tracer.startSpan(`invoke_agent ${agent}`, { attributes: { "gen_ai.operation.name": "invoke_agent", "gen_ai.agent.name": agent, "northbank.route": routeKind } });
    return root;
  };
  try {
    // Read the turn once. Anything that isn't a plain object with the expected own fields is refused before routing.
    let userId: string, message: string, classifier: ClassifierVerdict | undefined, approvalId: string | undefined;
    try {
      if (!turn || typeof turn !== "object") throw new Error("not an object");
      const own = (key: string) => (Object.hasOwn(turn, key) ? (turn as Record<string, unknown>)[key] : undefined);
      const [u, m, c, a] = [own("userId"), own("message"), own("classifier"), own("approvalId")];
      if (typeof u !== "string" || u === "" || typeof m !== "string") throw new Error("userId and message must be strings");
      if (a !== undefined && typeof a !== "string") throw new Error("approvalId must be a string");
      let verdict: ClassifierVerdict | undefined;
      if (c !== undefined) {
        if (!c || typeof c !== "object") throw new Error("classifier must be an object");
        const specialist = Object.hasOwn(c, "specialist") ? (c as Record<string, unknown>).specialist : undefined;
        const confidence = Object.hasOwn(c, "confidence") ? (c as Record<string, unknown>).confidence : undefined;
        if (typeof specialist !== "string" || typeof confidence !== "number" || !Number.isFinite(confidence)) throw new Error("classifier must have a specialist and a confidence");
        verdict = { specialist, confidence };
      }
      [userId, message, classifier, approvalId] = [u, m, verdict, a];
    } catch {
      const span = open("router", "none");
      fail("invalid-turn");
      span.setAttribute("northbank.failure_reason", "invalid-turn");
      return { route: null, outcomes, failure, traceId: span.traceId };
    }

    const r = route(team, message, classifier);
    if ("reason" in r) {
      const span = open("router", "clarify");
      fail(r.reason === "no specialist matches" ? "clarify-no-match" : "clarify-ambiguous");
      span.setAttribute("northbank.failure_reason", failure!);
      return { route: r, outcomes, failure, traceId: span.traceId };
    }
    const specialist = team.specialists.find((s) => s.name === r.to)!;
    const span = open(specialist.name, r.by);

    const model = Object.hasOwn(models, specialist.name) ? models[specialist.name] : undefined;
    if (typeof model !== "function") {
      fail("no-model");
      span.setAttribute("northbank.failure_reason", "no-model");
      return { route: r, outcomes, failure, traceId: span.traceId };
    }
    let proposed: unknown;
    try {
      proposed = model(specialist, message);
    } catch {
      span.recordError(spanError("ModelError"));
      fail("model-error");
      span.setAttribute("northbank.failure_reason", "model-error");
      return { route: r, outcomes, failure, traceId: span.traceId };
    }
    // Copy the list once: a getter or a later change can't add calls after the length check.
    let calls: unknown[];
    try {
      if (!Array.isArray(proposed) || proposed.length > MAX_TOOL_CALLS) throw new Error("bad list");
      calls = Array.from({ length: proposed.length }, (_, i) => proposed[i]);
    } catch {
      fail("invalid-model-output");
      span.setAttribute("northbank.failure_reason", "invalid-model-output");
      return { route: r, outcomes, failure, traceId: span.traceId };
    }
    span.setAttribute("northbank.tool_calls", calls.length);

    for (const raw of calls) {
      // Snapshot the call, as dispatch does, so the span names the tool that is dispatched.
      let call: ToolCall | undefined;
      try {
        if (raw && typeof raw === "object") {
          const { name, args } = raw as ToolCall;
          if (typeof name === "string" && args && typeof args === "object" && !Array.isArray(args)) call = { name, args: structuredClone(args) };
        }
      } catch {
        call = undefined;
      }
      const known = call !== undefined && Object.hasOwn(team.catalog, call.name);
      const toolName = known ? call!.name : "unknown";
      const child = tracer.startSpan(`execute_tool ${toolName}`, { parent: span, attributes: { "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": toolName } });
      const refuse = (reason: FailureReason) => {
        child.setAttribute("northbank.tool.outcome", "refused");
        child.setAttribute("northbank.failure_reason", reason);
        fail(reason);
      };
      if (call === undefined) {
        outcomes.push({ tool: "(invalid)", outcome: "refused", reason: "the call can't be read or copied" });
        refuse("invalid-call");
        child.end();
        continue;
      }
      let outcome: Outcome;
      try {
        outcome = dispatch(team, gate, { userId, specialist: specialist.name, call, approvalId }, run);
      } catch {
        child.recordError(spanError("ToolError"));
        child.setAttribute("northbank.tool.outcome", "failed");
        child.setAttribute("northbank.failure_reason", "tool-error");
        fail("tool-error");
        outcomes.push({ tool: toolName, outcome: "refused", reason: "the tool failed" });
        child.end();
        break;
      }
      outcomes.push(outcome);
      if (outcome.outcome === "refused") refuse(!known ? "unknown-tool" : !specialist.tools.includes(call.name) ? "tool-not-allowed" : "approval-refused");
      else child.setAttribute("northbank.tool.outcome", outcome.outcome);
      child.end();
    }
    return { route: r, outcomes, failure, traceId: span.traceId };
  } catch {
    // Something unexpected (a throwing team or tracer): no further calls run, and the turn is reported, not thrown.
    if (root) {
      root.recordError(spanError("TurnError"));
      if (failure === null) root.setAttribute("northbank.failure_reason", "invalid-turn");
    }
    return { route: null, outcomes, failure: failure ?? "invalid-turn", traceId: root?.traceId ?? null };
  } finally {
    root?.end();
  }
}

export interface ErrorRow {
  reason: FailureReason;
  stage: FailureStage;
  /** How many spans carry this reason. */
  occurrences: number;
  /** How many turns (traces) have it at least once. */
  turns: number;
  /** turns divided by all turns, to three decimals. */
  shareOfTurns: number;
}
export interface ErrorAnalysis {
  /** False when any span couldn't be read or contradicts the rules; the table then covers only the spans that could. */
  ok: boolean;
  turns: number;
  failedTurns: number;
  rows: ErrorRow[];
  problems: string[];
}
/** The most spans one analysis reads. A longer list is refused whole. */
export const MAX_ANALYSED_SPANS = 100_000;

/**
 * An error-analysis table from finished spans: one row per failure reason, with how many turns it affects, most turns
 * first. A turn is an `invoke_agent` root span, and each `execute_tool` span must name that root as its parent. Only own
 * properties are read and every value is checked. Each of these is reported in `problems` and makes `ok` false: an
 * unreadable span, a missing or repeated span id (a repeat is skipped, so an exporter's duplicate is never counted twice),
 * an unknown reason, a reason on the wrong kind of span, a second root in one trace, and a tool span whose parent isn't its
 * trace's root. It never throws.
 */
export function errorAnalysis(spans: unknown): ErrorAnalysis {
  const problems: string[] = [];
  let problemCount = 0;
  const problem = (message: string) => {
    problemCount++;
    if (problems.length < 20) problems.push(message);
  };
  const result = (rows: ErrorRow[], turns: number, failedTurns: number): ErrorAnalysis => {
    if (problemCount > problems.length) problems.push(`…and ${problemCount - problems.length} more`);
    return { ok: problemCount === 0, turns, failedTurns, rows, problems };
  };
  try {
    if (!Array.isArray(spans)) {
      problem("spans must be a list");
      return result([], 0, 0);
    }
    if (spans.length > MAX_ANALYSED_SPANS) {
      problem(`${spans.length} spans is more than ${MAX_ANALYSED_SPANS}`);
      return result([], 0, 0);
    }
    // First pass: read each span once into a checked copy. Children finish before their root, so links are checked after.
    type Read = { index: number; traceId: string; spanId: string; parentSpanId?: string; operation: "invoke_agent" | "execute_tool"; reason?: FailureReason };
    const read: Read[] = [];
    const spanIds = new Set<string>();
    for (let i = 0; i < spans.length; i++) {
      try {
        const s: unknown = spans[i];
        if (!s || typeof s !== "object" || Array.isArray(s)) throw new Error("not an object");
        const own = (key: string) => (Object.hasOwn(s, key) ? (s as Record<string, unknown>)[key] : undefined);
        const [traceId, spanId, parentSpanId, attributes] = [own("traceId"), own("spanId"), own("parentSpanId"), own("attributes")];
        if (typeof traceId !== "string" || traceId === "" || !attributes || typeof attributes !== "object" || Array.isArray(attributes)) throw new Error("no traceId or attributes");
        if (typeof spanId !== "string" || spanId === "") {
          problem(`span ${i} has no spanId`);
          continue;
        }
        if (spanIds.has(spanId)) {
          problem(`span ${i} repeats spanId ${spanId}: the copy isn't counted`);
          continue;
        }
        spanIds.add(spanId);
        if (parentSpanId !== undefined && (typeof parentSpanId !== "string" || parentSpanId === "")) throw new Error("bad parentSpanId");
        const attr = (key: string) => (Object.hasOwn(attributes, key) ? (attributes as Record<string, unknown>)[key] : undefined);
        const operation = attr("gen_ai.operation.name");
        const reason = attr("northbank.failure_reason");
        if (operation !== "invoke_agent" && operation !== "execute_tool") {
          if (reason !== undefined) problem(`span ${i} has a failure reason but is neither invoke_agent nor execute_tool`);
          continue; // model and retrieval spans from A2.7 aren't part of this table
        }
        let checked: FailureReason | undefined;
        if (reason !== undefined) {
          if (typeof reason !== "string" || !Object.hasOwn(FAILURE_STAGES, reason)) {
            problem(`span ${i} has an unknown failure reason`);
            continue;
          }
          const stage = FAILURE_STAGES[reason as FailureReason];
          const onRoot = stage === "route" || stage === "model";
          if (onRoot !== (operation === "invoke_agent")) {
            problem(`span ${i}: ${reason} belongs on ${onRoot ? "the invoke_agent" : "an execute_tool"} span`);
            continue;
          }
          checked = reason as FailureReason;
        }
        read.push({ index: i, traceId, spanId, parentSpanId: parentSpanId as string | undefined, operation, reason: checked });
      } catch {
        problem(`span ${i} can't be read`);
      }
    }
    // Roots: one invoke_agent span per trace, with no parent.
    const roots = new Map<string, string>();
    for (const r of read) {
      if (r.operation !== "invoke_agent") continue;
      if (r.parentSpanId !== undefined) problem(`span ${r.index} is an invoke_agent span with a parent`);
      else if (roots.has(r.traceId)) problem(`trace ${r.traceId} has more than one invoke_agent span`);
      else roots.set(r.traceId, r.spanId);
    }
    const failed = new Set<string>();
    const seen = new Map<FailureReason, { occurrences: number; traces: Set<string> }>();
    for (const r of read) {
      if (r.operation === "invoke_agent" && roots.get(r.traceId) !== r.spanId) continue; // a rejected root
      if (r.operation === "execute_tool") {
        if (!roots.has(r.traceId)) {
          problem(`span ${r.index} is a tool span whose trace has no invoke_agent span`);
          continue;
        }
        if (r.parentSpanId !== roots.get(r.traceId)) {
          problem(`span ${r.index} is a tool span whose parent isn't its trace's invoke_agent span`);
          continue;
        }
      }
      if (r.reason === undefined) continue;
      const entry = seen.get(r.reason) ?? { occurrences: 0, traces: new Set<string>() };
      entry.occurrences++;
      entry.traces.add(r.traceId);
      seen.set(r.reason, entry);
      failed.add(r.traceId);
    }
    const turns = roots.size;
    const rows: ErrorRow[] = [...seen].map(([reason, e]) => ({
      reason,
      stage: FAILURE_STAGES[reason],
      occurrences: e.occurrences,
      turns: e.traces.size,
      shareOfTurns: turns === 0 ? 0 : Math.round((e.traces.size / turns) * 1000) / 1000,
    }));
    rows.sort((a, b) => b.turns - a.turns || b.occurrences - a.occurrences || (a.reason < b.reason ? -1 : 1));
    return result(rows, turns, failed.size);
  } catch {
    problem("the spans can't be read");
    return result([], 0, 0);
  }
}
