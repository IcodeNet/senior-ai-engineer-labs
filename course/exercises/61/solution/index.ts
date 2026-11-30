import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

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
  const s = team.specialists.find((x) => x.name === input.specialist);
  if (!s) return { tool: input.call.name, outcome: "refused", reason: `unknown specialist ${input.specialist}` };
  if (!s.tools.includes(input.call.name)) {
    const owner = team.specialists.find((x) => x.tools.includes(input.call.name));
    return { tool: input.call.name, outcome: "refused", reason: owner ? `${input.call.name} belongs to ${owner.name}, not ${s.name}` : `${input.call.name} is not a tool` };
  }
  if (team.catalog[input.call.name].sideEffect) {
    if (input.approvalId === undefined) {
      const pending = gate.request(input.userId, s.name, input.call);
      // The model sees only that the call waits; the nonce reaches the user through gate.promptsFor, never this result.
      return { tool: input.call.name, outcome: "needs-approval", approvalId: pending.id, message: "waiting for the user to approve" };
    }
    const spent = gate.consume(input.approvalId, input.userId, s.name, input.call);
    if (!spent.ok) return { tool: input.call.name, outcome: "refused", reason: spent.reason };
  }
  return { tool: input.call.name, outcome: "ran", result: run(input.call) };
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
