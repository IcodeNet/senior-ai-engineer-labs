import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { GEN_AI, attachSignals, createTracer, exportBatch, keepTrace, toOtelSpan, traceRatio, type SamplingPolicy, type SpanRecord } from "./index.ts";

const PROMPT = "My card number is 4111 1111 1111 1111, why was I charged an overdraft fee?";
const ANSWER = "There is no fee for an unarranged overdraft [S1].";
const POLICY: SamplingPolicy = { rate: 0.1, slowMs: 5000, minGroundedness: 3 };
const PROVIDER = { provider: "azure.ai.openai" };

/** One Northbank request: a root span, a retrieval span and a chat span, with prompt text where it must never be exported. */
function request(id: string, options: { ms?: number; fail?: boolean; groundedness?: number; safe?: boolean; resolved?: boolean } = {}): SpanRecord[] {
  let clock = 0;
  let n = 0;
  const tracer = createTracer({ now: () => clock, newId: () => (n++ === 0 ? id : `${id}-s${n}`) });
  const root = tracer.startSpan("northbank.answer", { attributes: { "northbank.tenant": "t-3f2a", "app.question": PROMPT } });
  const retrieve = tracer.startSpan("northbank.retrieve", { parent: root, attributes: { "northbank.retrieved_docs": 5 } });
  clock += 80;
  retrieve.end();
  const chat = tracer.startSpan("chat gpt-5-mini", { parent: root, attributes: { [GEN_AI.model]: "gpt-5-mini", [GEN_AI.inputTokens]: 1500, [GEN_AI.outputTokens]: 120, "gen_ai.input.messages": PROMPT, "gen_ai.output.messages": ANSWER } });
  clock += (options.ms ?? 1200) - 80;
  if (options.fail) chat.recordError(new TypeError(`failed on: ${PROMPT}`));
  chat.end();
  attachSignals(root, { groundedness: options.groundedness ?? 5, citationsResolved: options.resolved ?? true, safetyPassed: options.safe ?? true });
  root.end();
  return tracer.finished();
}

describe("mapping spans to OpenTelemetry", () => {
  test("model spans carry the gen_ai attributes, as a CLIENT span with the operation and provider names", () => {
    const chat = toOtelSpan(request("t1").find((s) => s.name.startsWith("chat"))!, PROVIDER);
    assert.equal(chat.kind, "CLIENT");
    assert.deepEqual(chat.attributes, { [GEN_AI.model]: "gpt-5-mini", [GEN_AI.inputTokens]: 1500, [GEN_AI.outputTokens]: 120, "gen_ai.operation.name": "chat", "gen_ai.provider.name": "azure.ai.openai" });
    assert.equal(chat.startTimeUnixNano, "80000000");
    assert.equal(chat.parentSpanId, "t1-s2");
  });

  test("an embedding call is named embeddings; an explicit operation name is kept", () => {
    const embed: SpanRecord = { traceId: "t", spanId: "s", name: "embeddings", startMs: 0, endMs: 5, durationMs: 5, status: "ok", attributes: { [GEN_AI.model]: "text-embedding-3-small", [GEN_AI.inputTokens]: 12 } };
    assert.equal(toOtelSpan(embed, PROVIDER).attributes["gen_ai.operation.name"], "embeddings");
    assert.equal(toOtelSpan({ ...embed, attributes: { ...embed.attributes, "gen_ai.operation.name": "chat" } }, PROVIDER).attributes["gen_ai.operation.name"], "chat");
  });

  test("no prompt or answer text reaches an exported span, and the dropped attributes are counted", () => {
    const spans = request("t2", { fail: true }).map((s) => toOtelSpan(s, PROVIDER));
    const text = JSON.stringify(spans);
    for (const secret of [PROMPT, ANSWER, "4111", "overdraft fee"]) assert.ok(!text.includes(secret), `exported spans contain ${secret}`);
    assert.equal(spans.find((s) => s.name.startsWith("chat"))!.droppedAttributesCount, 2);
    assert.equal(spans.find((s) => s.name === "northbank.answer")!.droppedAttributesCount, 1);
  });

  test("an error is exported by type, with status ERROR, never by message", () => {
    const chat = request("t3", { fail: true }).map((s) => toOtelSpan(s, PROVIDER)).find((s) => s.name.startsWith("chat"))!;
    assert.deepEqual([chat.status.code, chat.attributes["error.type"]], ["ERROR", "TypeError"]);
  });

  test("online grounding and safety signals go on the answer span", () => {
    const root = toOtelSpan(request("t4", { groundedness: 4 }).find((s) => s.name === "northbank.answer")!, PROVIDER);
    assert.deepEqual([root.attributes["northbank.signal.groundedness"], root.attributes["northbank.signal.safety_passed"], root.attributes["northbank.tenant"]], [4, true, "t-3f2a"]);
    const tracer = createTracer({ now: () => 0, newId: () => "x" });
    assert.throws(() => attachSignals(tracer.startSpan("a"), { groundedness: 0, citationsResolved: true, safetyPassed: true }), RangeError);
  });
});

describe("sampling", () => {
  test("error, slow and failed-signal traces are always kept, even at rate 0", () => {
    const never = { ...POLICY, rate: 0 };
    assert.deepEqual(keepTrace(request("e1", { fail: true }), never), { keep: true, reason: "error" });
    assert.deepEqual(keepTrace(request("e2", { ms: 6000 }), never), { keep: true, reason: "slow" });
    assert.deepEqual(keepTrace(request("e3", { groundedness: 2 }), never), { keep: true, reason: "signal" });
    assert.deepEqual(keepTrace(request("e4", { safe: false }), never), { keep: true, reason: "signal" });
    assert.deepEqual(keepTrace(request("e5"), never), { keep: false, reason: "dropped" });
  });

  test("unresolved citations alone keep a trace, whatever its groundedness and safety", () => {
    assert.deepEqual(keepTrace(request("c1", { resolved: false }), { ...POLICY, rate: 0 }), { keep: true, reason: "signal" });
  });

  test("a root span of exactly slowMs is slow; one millisecond less is not", () => {
    const never = { ...POLICY, rate: 0 };
    assert.deepEqual(keepTrace(request("s1", { ms: 5000 }), never), { keep: true, reason: "slow" });
    assert.deepEqual(keepTrace(request("s2", { ms: 4999 }), never), { keep: false, reason: "dropped" });
  });

  test("an ordinary trace is kept when its ratio is below the rate, and dropped at or above it", () => {
    for (const id of ["low", "mid", "high", "trace-7"]) {
      const ratio = traceRatio(id);
      assert.ok(ratio >= 0 && ratio < 1);
      assert.equal(keepTrace(request(id), { ...POLICY, rate: Math.min(1, ratio + 1e-6) }).keep, true, `${id} at just above its ratio`);
      assert.equal(keepTrace(request(id), { ...POLICY, rate: ratio }).keep, false, `${id} at its own ratio`);
    }
  });

  test("the sample rate is honoured for ordinary traces, and the decision is the same every time", () => {
    const records = Array.from({ length: 2000 }, (_, i) => request(`trace-${i}`)).flat();
    const batch = exportBatch(records, POLICY, PROVIDER);
    assert.equal(batch.kept + batch.dropped, 2000);
    assert.ok(batch.kept >= 160 && batch.kept <= 240, `kept ${batch.kept} of 2000 at rate 0.1`);
    assert.deepEqual(exportBatch(records, POLICY, PROVIDER).kept, batch.kept);
    assert.equal(batch.spans.length, batch.kept * 3);
    assert.equal(exportBatch(records, { ...POLICY, rate: 1 }, PROVIDER).kept, 2000);
    assert.equal(traceRatio("trace-7"), traceRatio("trace-7"));
  });

  test("a batch keeps every must-keep trace and reports why each trace was kept or dropped", () => {
    const records = [...request("a", { fail: true }), ...request("b", { ms: 9000 }), ...Array.from({ length: 50 }, (_, i) => request(`o${i}`)).flat()];
    const batch = exportBatch(records, { ...POLICY, rate: 0 }, PROVIDER);
    assert.deepEqual(batch.reasons, { error: 1, slow: 1, dropped: 50 });
    assert.deepEqual(new Set(batch.spans.map((s) => s.traceId)), new Set(["a", "b"]));
    assert.throws(() => keepTrace(request("r"), { ...POLICY, rate: 1.5 }), RangeError);
  });
});
