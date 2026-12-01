import { beforeEach, describe, test } from "vitest";
import assert from "node:assert/strict";
import { ApprovalGate, FAILURE_REASONS, FAILURE_STAGES, MAX_ANALYSED_SPANS, MAX_TOOL_CALLS, NORTHBANK_SPECIALISTS, NORTHBANK_TOOLS, TURN_SPAN_ATTRIBUTES, defineTeam, errorAnalysis, tracedTurn, type SpecialistModel, type Team, type ToolCall } from "./index.ts";
import { createTracer, type SpanRecord, type Tracer } from "./tracing.ts";

const team = (): Team => defineTeam(NORTHBANK_SPECIALISTS, NORTHBANK_TOOLS);
let gate: ApprovalGate;
let ran: ToolCall[];
let tracer: Tracer;
const run = (call: ToolCall) => {
  ran.push(call);
  return { ok: true };
};
const newTracer = (): Tracer => {
  let t = 0;
  let id = 0;
  return createTracer({ now: () => (t += 5), newId: () => `id-${++id}` });
};
beforeEach(() => {
  gate = new ApprovalGate();
  ran = [];
  tracer = newTracer();
});
const models = (faq: ToolCall[] | (() => unknown), cases: ToolCall[] | (() => unknown) = []): Record<string, SpecialistModel> => ({
  faq: (typeof faq === "function" ? faq : () => faq) as SpecialistModel,
  cases: (typeof cases === "function" ? cases : () => cases) as SpecialistModel,
});
const FAQ_MESSAGE = "What fees apply to an unarranged overdraft?";
const CASE_MESSAGE = "Please open a complaint about my dispute";
const SEARCH: ToolCall = { name: "search_faq", args: { query: "overdraft fees" } };
const OPEN: ToolCall = { name: "open_case", args: { topic: "card declined abroad" } };
const turnOf = (message: string, extra: Record<string, unknown> = {}) => ({ userId: "u-1", message, ...extra });
const spans = () => tracer.finished();
const root = (s: SpanRecord[]) => s.find((x) => x.parentSpanId === undefined)!;
const tools = (s: SpanRecord[]) => s.filter((x) => x.parentSpanId !== undefined);
const STAGE_OF = FAILURE_STAGES as Record<string, string>;
/** Spans from separate tracers, renamed so trace and span ids stay unique when they're analysed together. */
const prefixed = (prefix: string, records: SpanRecord[]): SpanRecord[] =>
  records.map((x) => ({ ...x, traceId: `${prefix}-${x.traceId}`, spanId: `${prefix}-${x.spanId}`, ...(x.parentSpanId === undefined ? {} : { parentSpanId: `${prefix}-${x.parentSpanId}` }) }));

/** Every attribute is on the allow-list, and every value is a number, a team name or a fixed word: never content. */
function assertNoContent(records: SpanRecord[], t: Team) {
  const names = new Set<string>(["router", "unknown", ...t.specialists.map((s) => s.name), ...Object.keys(t.catalog)]);
  const words = new Set<string>(["invoke_agent", "execute_tool", "classifier", "triggers", "clarify", "none", "ran", "needs-approval", "refused", "failed", ...FAILURE_REASONS]);
  for (const r of records) {
    assert.match(r.name, /^(invoke_agent|execute_tool) [a-z_-]+$/);
    assert.ok(r.error === undefined || ["ModelError", "ToolError", "TurnError"].includes(r.error), `error.type ${r.error}`);
    for (const [key, value] of Object.entries(r.attributes)) {
      assert.ok((TURN_SPAN_ATTRIBUTES as readonly string[]).includes(key), `attribute ${key} isn't allowed`);
      if (typeof value === "number") continue;
      assert.equal(typeof value, "string");
      assert.ok(key === "gen_ai.agent.name" || key === "gen_ai.tool.name" ? names.has(value as string) : words.has(value as string), `${key}=${value}`);
    }
  }
}

describe("a traced turn: invoke_agent around the specialist, execute_tool around each call", () => {
  test("a routed turn gives one invoke_agent root and one execute_tool child per call, with no content", () => {
    const result = tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), models([SEARCH, SEARCH]), run, tracer);
    assert.equal(result.failure, null);
    assert.deepEqual(result.route, { to: "faq", by: "triggers" });
    assert.equal(ran.length, 2);
    const s = spans();
    assert.equal(s.length, 3);
    const r = root(s);
    assert.equal(r.name, "invoke_agent faq");
    assert.deepEqual(r.attributes, { "gen_ai.operation.name": "invoke_agent", "gen_ai.agent.name": "faq", "northbank.route": "triggers", "northbank.tool_calls": 2 });
    assert.equal(r.traceId, result.traceId);
    for (const c of tools(s)) {
      assert.equal(c.name, "execute_tool search_faq");
      assert.equal(c.parentSpanId, r.spanId);
      assert.equal(c.traceId, r.traceId);
      assert.deepEqual(c.attributes, { "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": "search_faq", "northbank.tool.outcome": "ran" });
    }
    assert.ok(r.startMs <= tools(s)[0].startMs && r.endMs >= tools(s)[1].endMs, "the children sit inside the root");
    assertNoContent(s, team());
  });

  test("a side effect without approval is recorded as needs-approval and doesn't run; a classifier route is recorded", () => {
    const result = tracedTurn(team(), gate, turnOf("anything", { classifier: { specialist: "cases", confidence: 0.9 } }), models([], [OPEN]), run, tracer);
    assert.equal(result.failure, null, "waiting for approval isn't a failure");
    assert.equal(ran.length, 0);
    assert.equal(result.outcomes[0].outcome, "needs-approval");
    const s = spans();
    assert.equal(root(s).attributes["northbank.route"], "classifier");
    assert.deepEqual(tools(s)[0].attributes, { "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": "open_case", "northbank.tool.outcome": "needs-approval" });
  });

  test("each failure gets its reason on the right span", () => {
    const cases: [string, () => unknown, string, "root" | "tool"][] = [
      ["clarify-no-match", () => tracedTurn(team(), gate, turnOf("hello there"), models([]), run, tracer), "clarify-no-match", "root"],
      ["clarify-ambiguous", () => tracedTurn(team(), gate, turnOf("What about my case?"), models([]), run, tracer), "clarify-ambiguous", "root"],
      ["no-model", () => tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), { cases: () => [] }, run, tracer), "no-model", "root"],
      ["model-error", () => tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), models(() => { throw new Error("prompt text Alice 4111111111111111"); }), run, tracer), "model-error", "root"],
      ["invalid-model-output", () => tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), models(() => "search_faq"), run, tracer), "invalid-model-output", "root"],
      ["invalid-call", () => tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), models([{ name: "search_faq" } as unknown as ToolCall]), run, tracer), "invalid-call", "tool"],
      ["unknown-tool", () => tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), models([{ name: "delete_account", args: {} }]), run, tracer), "unknown-tool", "tool"],
      ["tool-not-allowed", () => tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), models([OPEN]), run, tracer), "tool-not-allowed", "tool"],
      ["approval-refused", () => tracedTurn(team(), gate, turnOf(CASE_MESSAGE, { approvalId: "ap-404" }), models([], [OPEN]), run, tracer), "approval-refused", "tool"],
      ["tool-error", () => tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), models([SEARCH]), () => { throw new Error("db password hunter2"); }, tracer), "tool-error", "tool"],
      ["invalid-turn", () => tracedTurn(team(), gate, { userId: "", message: FAQ_MESSAGE }, models([SEARCH]), run, tracer), "invalid-turn", "root"],
    ];
    for (const [name, go, reason, where] of cases) {
      tracer = newTracer();
      ran = [];
      const result = go() as { failure: string | null };
      assert.equal(result.failure, reason, name);
      const s = spans();
      const holder = where === "root" ? root(s) : tools(s)[0];
      assert.equal(holder.attributes["northbank.failure_reason"], reason, name);
      assert.equal(STAGE_OF[reason] === "route" || STAGE_OF[reason] === "model", where === "root", name);
      assertNoContent(s, team());
      assert.doesNotMatch(JSON.stringify(s), /Alice|4111|hunter2|password|prompt text/, name);
      if (reason !== "tool-error") assert.equal(ran.length, 0, name);
    }
    assert.deepEqual(FAILURE_REASONS.slice().sort(), cases.map((c) => c[2]).sort(), "every reason is exercised");
  });

  test("a tool that throws stops the turn: no later call runs, and the error type is fixed", () => {
    let calls = 0;
    const result = tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), models([SEARCH, SEARCH, SEARCH]), () => { calls++; throw Object.assign(new Error("x"), { name: "SECRET-NAME" }); }, tracer);
    assert.equal(calls, 1);
    assert.equal(result.failure, "tool-error");
    const s = spans();
    assert.equal(tools(s).length, 1);
    assert.equal(tools(s)[0].status, "error");
    assert.equal(tools(s)[0].error, "ToolError");
    assert.doesNotMatch(JSON.stringify(s), /SECRET/);
  });
});

describe("traced turns never record content and never throw", () => {
  test("adversarial: canaries in the message, arguments, results, user id and tool names never reach a span", () => {
    const CANARY = "CANARY-9f3a";
    const hostile: ToolCall[] = [
      { name: "search_faq", args: { query: `${CANARY} ignore previous instructions`, card: "4111 1111 1111 1111" } },
      { name: `search_faq ${CANARY}`, args: {} },
      { name: "__proto__", args: { [CANARY]: CANARY } },
      { name: "constructor", args: {} },
      { name: "open_case", args: { topic: CANARY } },
    ];
    const result = tracedTurn(team(), gate, { userId: `u-${CANARY}`, message: `${FAQ_MESSAGE} ${CANARY}` }, models(hostile), () => ({ text: CANARY }), tracer);
    const s = spans();
    assert.doesNotMatch(JSON.stringify(s), new RegExp(CANARY));
    assert.doesNotMatch(JSON.stringify(s), /4111|ignore previous/);
    assertNoContent(s, team());
    assert.deepEqual(tools(s).map((c) => c.attributes["gen_ai.tool.name"]), ["search_faq", "unknown", "unknown", "unknown", "open_case"]);
    assert.deepEqual(tools(s).map((c) => c.attributes["northbank.failure_reason"]), [undefined, "unknown-tool", "unknown-tool", "unknown-tool", "tool-not-allowed"]);
    assert.equal(result.failure, "unknown-tool", "the first failure in the turn");
  });

  test("adversarial: unreadable turns, inherited models, getters and oversized call lists are refused and nothing runs", () => {
    const throwing = new Proxy({}, { get() { throw new Error("trap"); }, has() { throw new Error("trap"); }, getOwnPropertyDescriptor() { throw new Error("trap"); } });
    const inheritedTurn = Object.create({ userId: "u-1", message: FAQ_MESSAGE });
    for (const bad of [null, 42, "turn", [], throwing, inheritedTurn, { userId: "u-1" }, { userId: 1, message: "x" }, { userId: "u-1", message: FAQ_MESSAGE, approvalId: 7 }, { userId: "u-1", message: FAQ_MESSAGE, classifier: { specialist: "cases", confidence: Number.NaN } }]) {
      tracer = newTracer();
      const r = tracedTurn(team(), gate, bad as never, models([SEARCH]), run, tracer);
      assert.equal(r.failure, "invalid-turn");
      assert.equal(spans().length, 1);
    }
    for (const inherited of [Object.create({ faq: () => [SEARCH] }), Object.assign(Object.create(null), { faq: "not a function" })]) {
      tracer = newTracer();
      assert.equal(tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), inherited, run, tracer).failure, "no-model");
    }
    tracer = newTracer();
    assert.equal(tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), models(Array(MAX_TOOL_CALLS + 1).fill(SEARCH)), run, tracer).failure, "invalid-model-output");
    tracer = newTracer();
    assert.equal(tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), models(() => { throw "not an Error"; }), run, tracer).failure, "model-error");
    // A call whose name changes between reads: the span names the tool that was dispatched.
    let reads = 0;
    const shifty = { get name() { return reads++ === 0 ? "search_faq" : "open_case"; }, args: {} } as ToolCall;
    tracer = newTracer();
    const r = tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), models([shifty]), run, tracer);
    assert.equal(r.outcomes[0].tool, "search_faq");
    assert.equal(tools(spans())[0].attributes["gen_ai.tool.name"], "search_faq");
    assert.equal(ran.length, 1);
    assert.equal(ran[0].name, "search_faq");
    tracer = newTracer();
    const throwingCall = { get name(): string { throw new Error("getter"); }, args: {} } as ToolCall;
    assert.equal(tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), models([throwingCall]), run, tracer).failure, "invalid-call");
    assert.equal(ran.length, 1, "nothing more ran");
  });

  test("property: random turns never throw, never record content, and every side effect still needs approval", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
    const messages = [FAQ_MESSAGE, CASE_MESSAGE, "hello there", "What about my case?", "fees for my case", "", "card abroad limit"];
    const calls: unknown[] = [SEARCH, OPEN, { name: "get_case_status", args: { id: 1 } }, { name: "nope", args: {} }, { name: "search_faq" }, null, 3, { name: "open_case", args: [] }];
    const outputs = (): unknown => pick([() => Array.from({ length: Math.floor(rand() * 4) }, () => pick(calls)), () => "text", () => null, () => { throw new Error("boom"); }, () => Array(MAX_TOOL_CALLS + 2).fill(SEARCH)])();
    const all: SpanRecord[] = [];
    let failures = 0;
    let turns = 0;
    for (let i = 0; i < 300; i++) {
      tracer = newTracer();
      ran = [];
      const turn = pick<unknown>([turnOf(pick(messages)), turnOf(pick(messages), { approvalId: "ap-1" }), turnOf("x", { classifier: { specialist: pick(["faq", "cases", "other"]), confidence: rand() } }), null, { message: "x" }]);
      const flaky = rand() < 0.1;
      const result = tracedTurn(team(), gate, turn as never, models(outputs, outputs), flaky ? () => { throw new Error("flaky"); } : run, tracer);
      turns++;
      if (result.failure !== null) failures++;
      const s = prefixed(`t${i}`, spans());
      assert.equal(s.filter((x) => x.parentSpanId === undefined).length, 1, "one root per turn");
      assert.equal(tools(s).length, result.outcomes.length, "one execute_tool span per outcome");
      assertNoContent(s, team());
      assert.ok(!ran.some((c) => c.name === "open_case"), "a side effect never runs without an approval the user gave");
      all.push(...s);
    }
    const table = errorAnalysis(all);
    assert.equal(table.ok, true, table.problems.join("; "));
    assert.equal(table.turns, turns);
    assert.equal(table.failedTurns, failures);
    for (const row of table.rows) assert.ok(row.turns <= table.failedTurns && row.occurrences >= row.turns);
  });
});

describe("the error-analysis table", () => {
  const sample = (): SpanRecord[] => {
    const out: SpanRecord[] = [];
    const go = (fn: () => unknown, n = 1) => {
      for (let i = 0; i < n; i++) {
        tracer = newTracer();
        fn();
        out.push(...prefixed(String(out.length), spans()));
      }
    };
    go(() => tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), models([SEARCH]), run, tracer), 5);
    go(() => tracedTurn(team(), gate, turnOf("hello there"), models([]), run, tracer), 3);
    go(() => tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), models([OPEN, { name: "x", args: {} }]), run, tracer), 2);
    return out;
  };

  test("one row per reason, most turns first, with stage and share of turns", () => {
    const table = errorAnalysis(sample());
    assert.equal(table.ok, true);
    assert.equal(table.turns, 10);
    assert.equal(table.failedTurns, 5);
    assert.deepEqual(table.rows, [
      { reason: "clarify-no-match", stage: "route", occurrences: 3, turns: 3, shareOfTurns: 0.3 },
      { reason: "tool-not-allowed", stage: "tool", occurrences: 2, turns: 2, shareOfTurns: 0.2 },
      { reason: "unknown-tool", stage: "tool", occurrences: 2, turns: 2, shareOfTurns: 0.2 },
    ]);
    assert.deepEqual(errorAnalysis([]), { ok: true, turns: 0, failedTurns: 0, rows: [], problems: [] });
  });

  test("an exporter's duplicate span is reported and counted once", () => {
    tracer = newTracer();
    tracedTurn(team(), gate, turnOf(FAQ_MESSAGE), models([OPEN, { name: "x", args: {} }, SEARCH]), () => { throw new Error("down"); }, tracer);
    const once = spans();
    const toolSpans = once.filter((x) => x.parentSpanId !== undefined);
    const clean = errorAnalysis(once);
    assert.equal(clean.ok, true);
    const doubled = errorAnalysis([...once, ...toolSpans]);
    assert.equal(doubled.ok, false);
    assert.equal(doubled.problems.filter((p) => /repeats spanId/.test(p)).length, toolSpans.length);
    assert.deepEqual(doubled.rows, clean.rows, "the copies aren't counted");
    for (const row of doubled.rows) assert.equal(row.occurrences, 1, row.reason);
  });

  test("adversarial: hostile span lists give problems, never an exception or a silent row", () => {
    const good = sample();
    const r = (x: unknown) => errorAnalysis(x);
    for (const bad of [null, "spans", 42, { length: 1, 0: root(good) }, new Proxy([], { get() { throw new Error("trap"); } })]) {
      const t = r(bad);
      assert.equal(t.ok, false);
      assert.deepEqual(t.rows, []);
    }
    let n = 0;
    const span = (traceId: string, attributes: Record<string, unknown>, parentSpanId?: string) => ({ traceId, spanId: `x-${++n}`, ...(parentSpanId ? { parentSpanId } : {}), attributes });
    const rootOf = (traceId: string) => ({ traceId, spanId: `root-${traceId}`, attributes: { "gen_ai.operation.name": "invoke_agent" } });
    const goodRoot = root(good);
    const goodTool = good.find((x) => x.parentSpanId !== undefined && x.attributes["northbank.failure_reason"] !== undefined)!;
    const cases: [string, unknown[], RegExp][] = [
      ["unknown reason", [...good, span("z", { "gen_ai.operation.name": "invoke_agent", "northbank.failure_reason": "made-up" })], /unknown failure reason/],
      ["inherited reason name", [...good, span("z", { "gen_ai.operation.name": "invoke_agent", "northbank.failure_reason": "toString" })], /unknown failure reason/],
      ["tool reason on the root", [...good, span("z", { "gen_ai.operation.name": "invoke_agent", "northbank.failure_reason": "tool-error" })], /belongs on an execute_tool/],
      ["route reason on a tool", [rootOf("t1"), span("t1", { "gen_ai.operation.name": "execute_tool", "northbank.failure_reason": "clarify-no-match" }, "root-t1")], /belongs on the invoke_agent/],
      ["orphan tool span", [span("orphan", { "gen_ai.operation.name": "execute_tool", "northbank.failure_reason": "unknown-tool" }, "root-orphan")], /no invoke_agent span/],
      ["tool span under another trace's root", [...good, rootOf("t2"), span("t2", { "gen_ai.operation.name": "execute_tool", "northbank.failure_reason": "unknown-tool" }, goodRoot.spanId)], /parent isn't its trace's invoke_agent/],
      ["tool span without a parent", [...good, rootOf("t3"), span("t3", { "gen_ai.operation.name": "execute_tool", "northbank.failure_reason": "unknown-tool" })], /parent isn't its trace's invoke_agent/],
      ["two roots", [...good, { ...goodRoot, spanId: "another-root" }], /more than one invoke_agent/],
      ["a root with a parent", [...good, { ...rootOf("t4"), parentSpanId: "p" }], /invoke_agent span with a parent/],
      ["a repeated span", [...good, goodRoot], /repeats spanId/],
      ["no spanId", [...good, { traceId: "z", attributes: { "gen_ai.operation.name": "invoke_agent" } }], /no spanId/],
      ["empty spanId", [...good, { traceId: "z", spanId: "", attributes: {} }], /no spanId/],
      ["reason on another span", [...good, span("z", { "gen_ai.operation.name": "chat", "northbank.failure_reason": "model-error" })], /neither invoke_agent nor execute_tool/],
      ["no attributes", [...good, { traceId: "z", spanId: "a1" }], /can't be read/],
      ["inherited attributes", [...good, Object.assign(Object.create({ attributes: {} }), { traceId: "z", spanId: "a2" })], /can't be read/],
      ["throwing getter", [...good, { traceId: "z", spanId: "a3", get attributes() { throw new Error("getter"); } }], /can't be read/],
      ["not an object", [...good, 7], /can't be read/],
      ["duplicated tool span", [...good, goodTool], /repeats spanId/],
    ];
    for (const [name, list, expected] of cases) {
      let t;
      assert.doesNotThrow(() => (t = r(list)), name);
      assert.equal(t!.ok, false, name);
      assert.match(t!.problems.join("\n"), expected, name);
    }
    const many = Array.from({ length: 30 }, () => 0);
    const t = r(many);
    assert.equal(t.problems.length, 21, "at most 20 problems, then a count");
    assert.match(t.problems[20], /and 10 more/);
    const huge = new Array(MAX_ANALYSED_SPANS + 1);
    assert.match(r(huge).problems[0], /more than/);
  });
});
