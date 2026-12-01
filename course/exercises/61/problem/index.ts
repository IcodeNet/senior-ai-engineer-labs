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
  // TODO: at least two specialists; lower-case, unique names; each with at least one tool that exists in the catalog; no tool
  // TODO: owned by two specialists ("tool <t> is shared by <a> and <b>: give each role its own tools"). Return frozen copies.
  throw new Error("Not implemented: defineTeam");
}

/** The tools one specialist may see, as a copy. Nobody else's tools appear in its definition. */
export function toolsFor(team: Team, specialist: string): ToolSpec[] {
  // TODO: the specialist's own tools from the catalog, as copies; an unknown specialist is an error.
  throw new Error("Not implemented: toolsFor");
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
  // TODO: threshold in (0, 1]. Trust the classifier for a known specialist at or above the threshold (by "classifier"). Otherwise
  // TODO: count trigger words in the message per specialist: no match → clarify "no specialist matches"; a tie for first →
  // TODO: clarify "ambiguous between <a> and <b>"; else the top one (by "triggers").
  throw new Error("Not implemented: route");
}

/** A stable fingerprint of a call: the approval is for these exact arguments. */
export function callFingerprint(call: ToolCall): string {
  // TODO: sha256 of JSON [name, args] with object keys sorted at every level, so key order doesn't matter.
  throw new Error("Not implemented: callFingerprint");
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
    // TODO: refuse an empty user id; store a pending approval { id: "ap-<n>", userId, specialist, tool, fingerprint, nonce:
    // TODO: randomBytes(16) as hex } and return a copy.
    throw new Error("Not implemented: ApprovalGate.request");
  }

  /** The user's answer, from a request the UI sends when they press Approve or Deny: never from model or memory text. */
  decide(id: string, decision: { userId: string; approve: boolean; nonce: string }): Approval {
    // TODO: unknown id or another user → "approval not found"; a nonce that doesn't match (timingSafeEqual) → "the nonce
    // TODO: doesn't match"; not pending → "already <state>";
    // TODO: set approved or denied and return a copy.
    throw new Error("Not implemented: ApprovalGate.decide");
  }

  promptsFor(userId: string): ApprovalPrompt[] {
    // TODO: this user's pending approvals as { approvalId, specialist, tool, nonce }.
    throw new Error("Not implemented: ApprovalGate.promptsFor");
  }

  /** Spend an approval on the call it was given for. Anything else, or a second use, is refused. */
  consume(id: string | undefined, userId: string, specialist: string, call: ToolCall): { ok: boolean; reason: string } {
    // TODO: refuse with a reason unless the approval exists for this user, is approved, was given to this specialist, and matches
    // TODO: the tool and fingerprint ("is for a different call"). Mark it used, so it works once.
    throw new Error("Not implemented: ApprovalGate.consume");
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
  // TODO: first read the call once into a copy { name: String(name), args: structuredClone(args) } (not an object, args not an
  // TODO: object, or a failed copy → refused with tool "(invalid)"); use only the copy below, for the report and for run.
  // TODO: unknown specialist, or a tool it doesn't own ("<tool> belongs to <owner>, not <specialist>" / "<tool> is not a tool") → refused.
  // TODO: a side effect without approvalId → needs-approval with the pending approval's id and the message "waiting for the
  // TODO: user to approve" (never the nonce); with one → gate.consume,
  // TODO: refused on failure.
  // TODO: otherwise run it and return outcome "ran" with the result.
  throw new Error("Not implemented: dispatch");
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
  // TODO: route the message; clarify calls nothing. Otherwise ask the chosen specialist's model for calls (no model is an
  // TODO: error) and dispatch each with the user id and the turn's approvalId.
  throw new Error("Not implemented: handleTurn");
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

export interface SequentialStage {
  specialist: string;
  output: string;
  outcomes: Outcome[];
}
export type SequentialResult = { status: "done"; stages: SequentialStage[] } | { status: "paused" | "stopped"; at: string; stages: SequentialStage[]; reason?: string };

/**
 * Sequential orchestration: run the specialists in the pipeline's order, each seeing the message and the earlier outputs.
 * Every call goes through dispatch and the shared gate. A side effect that waits for approval pauses the pipeline, and a
 * refused call stops it, so no later stage builds on an incomplete step.
 */
export async function runSequential(
  team: Team,
  gate: ApprovalGate,
  turn: OrchestrationTurn,
  pipeline: string[],
  models: Record<string, StageModel>,
  run: (call: ToolCall) => unknown,
): Promise<SequentialResult> {
  // TODO: check the pipeline (at least one; known, unique specialists; each with a model, looked up with Object.hasOwn).
  // TODO: for each stage in order: call its model with the message and the earlier outputs; a malformed result (not an object,
  // TODO: output not a string, calls not a list of { name: string, args: object }) → { status: "stopped", at, reason:
  // TODO: "malformed result: …" } with nothing from it dispatched. Read output and calls once and copy the calls list once
  // TODO: (Array.from): check that copy, then dispatch from it, so the checked list is the one that runs. Dispatch every call through the
  // TODO: gate with turn.approvals[specialist] (Object.hasOwn), record { specialist, output, outcomes }; a refused call →
  // TODO: { status: "stopped", at }, a pending approval → { status: "paused", at }; later stages don't run. Else "done".
  throw new Error("Not implemented: runSequential");
}

export type ConcurrentResult =
  | { specialist: string; status: "done"; output: string; outcomes: Outcome[] }
  | { specialist: string; status: "timed-out" | "failed"; reason: string; outcomes: [] };

/**
 * Concurrent orchestration: every participant works on the same message at once, without seeing the others. Each one has
 * the same time limit; a participant that misses it is aborted and its calls are never dispatched, and one that throws is
 * reported as failed while the others continue. The merge is in the participants' order, not the order they finish, and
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
  // TODO: timeoutMs a positive integer (RangeError); check the participants as for runSequential.
  // TODO: start every model at once with previous: [] and its own AbortSignal; race each against the timeout (abort it,
  // TODO: "timed-out", "no answer within <ms> ms"; clear the timer); a throw is "failed" with its message.
  // TODO: check every result's shape before dispatching any (as in runSequential, on one copy of its calls list, which is
  // TODO: also the list that is dispatched); a malformed one is "failed", "malformed result: …".
  // TODO: merge in the participants' order, and only then dispatch each "done" participant's calls through the gate in that order.
  throw new Error("Not implemented: runConcurrent");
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
  // TODO: read the turn once (own string userId and message, optional classifier and approvalId); anything else → invalid-turn.
  // TODO: route; a clarify route opens "invoke_agent router" with northbank.route "clarify" and clarify-no-match or clarify-ambiguous.
  // TODO: otherwise open "invoke_agent <specialist>" with gen_ai.operation.name, gen_ai.agent.name and northbank.route.
  // TODO: model failures go on the root: no-model (own function only), model-error (span error type "ModelError"),
  // TODO:   invalid-model-output (not a list, or more than MAX_TOOL_CALLS); set northbank.tool_calls to the count.
  // TODO: each call: snapshot it, open "execute_tool <tool>" (a catalog name, else "unknown") under the root, dispatch it,
  // TODO:   and record northbank.tool.outcome plus invalid-call, unknown-tool, tool-not-allowed or approval-refused.
  // TODO: a tool that throws: span error type "ToolError", outcome "failed", tool-error, and stop the turn.
  // TODO: record only TURN_SPAN_ATTRIBUTES, never content; never throw; end the root span.
  throw new Error("Not implemented: tracedTurn");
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
  // TODO: a list of at most MAX_ANALYSED_SPANS; read only own traceId, spanId, parentSpanId and attributes, and catch
  // TODO:   anything unreadable. A missing spanId is a problem; a repeated one is a problem and the copy is skipped.
  // TODO: invoke_agent spans are turns (one per trace); invoke_agent and execute_tool spans may carry a known reason,
  // TODO:   route and model reasons on the root and tool and approval reasons on a tool span whose parent is its trace's root.
  // TODO: rows per reason: stage, occurrences, turns, shareOfTurns (3 decimals), sorted by turns, occurrences, reason.
  // TODO: every problem makes ok false; list at most 20, then "…and N more". Never throw.
  throw new Error("Not implemented: errorAnalysis");
}
