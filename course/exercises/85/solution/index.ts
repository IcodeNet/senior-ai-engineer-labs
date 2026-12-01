import { createHmac } from "node:crypto";

export type AttributeValue = string | number | boolean;

export interface SpanRecord {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  status: "ok" | "error";
  error?: string;
  attributes: Record<string, AttributeValue>;
}

export interface Span {
  readonly traceId: string;
  readonly spanId: string;
  setAttribute(key: string, value: AttributeValue): void;
  recordError(error: unknown): void;
  end(): void;
}

export interface Tracer {
  startSpan(name: string, options?: { parent?: Span; attributes?: Record<string, AttributeValue> }): Span;
  finished(): SpanRecord[];
}

export interface TraceSummary {
  totalMs: number;
  inputTokens: number;
  outputTokens: number;
  llmCalls: number;
  slowestChild?: string;
  errors: number;
}

/** OpenTelemetry GenAI semantic-convention attribute names. */
export const GEN_AI = {
  model: "gen_ai.request.model",
  inputTokens: "gen_ai.usage.input_tokens",
  outputTokens: "gen_ai.usage.output_tokens",
} as const;

export function createTracer(options: { now: () => number; newId: () => string }): Tracer {
  const done: SpanRecord[] = [];
  return {
    startSpan(name, { parent, attributes = {} } = {}) {
      const traceId = parent ? parent.traceId : options.newId();
      const spanId = options.newId();
      const startMs = options.now();
      const attrs: Record<string, AttributeValue> = { ...attributes };
      let status: "ok" | "error" = "ok";
      let error: string | undefined;
      let ended = false;
      return {
        traceId,
        spanId,
        setAttribute(key, value) {
          if (!ended) attrs[key] = value;
        },
        recordError(err) {
          status = "error";
          error = err instanceof Error ? err.name : "UnknownError";
        },
        end() {
          if (ended) return;
          ended = true;
          const endMs = options.now();
          const record: SpanRecord = { traceId, spanId, name, startMs, endMs, durationMs: endMs - startMs, status, attributes: attrs };
          if (parent) record.parentSpanId = parent.spanId;
          if (error) record.error = error;
          done.push(record);
        },
      };
    },
    finished() {
      return [...done];
    },
  };
}

export async function withSpan<T>(tracer: Tracer, name: string, parent: Span | undefined, fn: (span: Span) => Promise<T>): Promise<T> {
  const span = tracer.startSpan(name, { parent });
  try {
    return await fn(span);
  } catch (error) {
    span.recordError(error);
    throw error;
  } finally {
    span.end();
  }
}

export function summariseTrace(spans: SpanRecord[], traceId: string): TraceSummary {
  const trace = spans.filter((span) => span.traceId === traceId);
  const root = trace.find((span) => span.parentSpanId === undefined);
  if (!root) throw new Error(`no root span for trace ${traceId}`);
  const number = (value: AttributeValue | undefined) => (typeof value === "number" ? value : 0);
  let slowest: SpanRecord | undefined;
  for (const span of trace) if (span !== root && (!slowest || span.durationMs > slowest.durationMs)) slowest = span;
  return {
    totalMs: root.durationMs,
    inputTokens: trace.reduce((sum, span) => sum + number(span.attributes[GEN_AI.inputTokens]), 0),
    outputTokens: trace.reduce((sum, span) => sum + number(span.attributes[GEN_AI.outputTokens]), 0),
    llmCalls: trace.filter((span) => GEN_AI.model in span.attributes).length,
    slowestChild: slowest?.name,
    errors: trace.filter((span) => span.status === "error").length,
  };
}

/**
 * HMAC-SHA-256 keyed with a secret held in a key vault, truncated to 16 hex characters. A plain or salted hash of a
 * guessable ID (u-0001…u-9999) can be reversed by anyone who knows the salt by hashing every candidate; without the
 * key that enumeration is impossible. The output is still personal data under GDPR (pseudonymised, not anonymised).
 */
export function pseudonymise(value: string, key: string): string {
  if (!key) throw new Error("a secret key is required");
  return createHmac("sha256", key).update(value).digest("hex").slice(0, 16);
}

/** Masks emails, IBAN-like strings and long digit runs (cards, accounts) in free text. */
export function maskFreeText(text: string): string {
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[EMAIL]")
    .replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g, "[IBAN]")
    .replace(/\d(?:[ -]?\d){12,}/g, "[NUMBER]");
}

export function safeLogRecord(
  event: string,
  fields: Record<string, unknown>,
  policy: { allow: string[]; pseudonymise: string[]; key: string; maxLength?: number },
): Record<string, AttributeValue> {
  const maxLength = policy.maxLength ?? 200;
  const record: Record<string, AttributeValue> = { event };
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (policy.pseudonymise.includes(key) && typeof value === "string") record[key] = pseudonymise(value, policy.key);
    else if (!policy.allow.includes(key)) dropped.push(key);
    else if (typeof value === "number" || typeof value === "boolean") record[key] = value;
    else if (typeof value === "string")
      record[key] = maskFreeText(value).slice(0, maxLength);
    else dropped.push(key);
  }
  if (dropped.length) record.droppedFields = dropped.sort().join(",");
  return record;
}

/* ── Exporting traces: OpenTelemetry spans for Application Insights or Foundry tracing, with sampling and online signals ── */

/** The attributes the exporter may send. Everything else on a span is dropped and counted, so prompt text can't leak by accident. */
export const EXPORT_ALLOW = new Set<string>([
  "gen_ai.operation.name",
  "gen_ai.provider.name",
  GEN_AI.model,
  "gen_ai.response.model",
  GEN_AI.inputTokens,
  GEN_AI.outputTokens,
  "error.type",
  "northbank.tenant",
  "northbank.retrieved_docs",
  "northbank.signal.groundedness",
  "northbank.signal.citations_resolved",
  "northbank.signal.safety_passed",
]);
/** Attributes that carry message content. The exporter never sends them, whatever the allow-list says. */
export const CONTENT_ATTRIBUTES = ["gen_ai.input.messages", "gen_ai.output.messages", "gen_ai.system_instructions", "gen_ai.prompt", "gen_ai.completion"];

/** An exported span in the OpenTelemetry shape (times in Unix nanoseconds, as strings). */
export interface OtelSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: "INTERNAL" | "CLIENT";
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  status: { code: "OK" | "ERROR" };
  attributes: Record<string, AttributeValue>;
  droppedAttributesCount: number;
}

export interface OnlineSignals {
  /** A cheap online groundedness score from 1 to 5 (for example, the share of sentences with resolvable citations, scaled). */
  groundedness: number;
  citationsResolved: boolean;
  safetyPassed: boolean;
}

export interface SamplingPolicy {
  /** Share of ordinary traces to keep, from 0 to 1. */
  rate: number;
  /** A trace whose root span lasts at least this long is always kept. */
  slowMs: number;
  /** A trace whose groundedness is below this is always kept. */
  minGroundedness: number;
}

/** Map a finished span to an exportable OpenTelemetry span. Model spans get the GenAI operation and provider names. */
export function toOtelSpan(record: SpanRecord, options: { provider: string }): OtelSpan {
  const attributes: Record<string, AttributeValue> = {};
  let dropped = 0;
  for (const [key, value] of Object.entries(record.attributes)) {
    if (CONTENT_ATTRIBUTES.includes(key) || !EXPORT_ALLOW.has(key)) dropped++;
    else attributes[key] = value;
  }
  const isModelCall = GEN_AI.model in attributes;
  if (isModelCall) {
    attributes["gen_ai.operation.name"] ??= GEN_AI.inputTokens in attributes && !(GEN_AI.outputTokens in attributes) ? "embeddings" : "chat";
    attributes["gen_ai.provider.name"] ??= options.provider;
  }
  if (record.status === "error") attributes["error.type"] = record.error ?? "UnknownError";
  const nanos = (ms: number) => (BigInt(Math.round(ms)) * 1_000_000n).toString();
  const span: OtelSpan = {
    traceId: record.traceId,
    spanId: record.spanId,
    name: record.name,
    kind: isModelCall ? "CLIENT" : "INTERNAL",
    startTimeUnixNano: nanos(record.startMs),
    endTimeUnixNano: nanos(record.endMs),
    status: { code: record.status === "error" ? "ERROR" : "OK" },
    attributes,
    droppedAttributesCount: dropped,
  };
  if (record.parentSpanId) span.parentSpanId = record.parentSpanId;
  return span;
}

/** Put the online grounding and safety signals on the answer span, where continuous evaluation and alerts can read them. */
export function attachSignals(span: Span, signals: OnlineSignals): void {
  if (!(signals.groundedness >= 1 && signals.groundedness <= 5)) throw new RangeError("groundedness must be between 1 and 5");
  span.setAttribute("northbank.signal.groundedness", signals.groundedness);
  span.setAttribute("northbank.signal.citations_resolved", signals.citationsResolved);
  span.setAttribute("northbank.signal.safety_passed", signals.safetyPassed);
}

/** A deterministic number in [0, 1) from the trace ID, so every service makes the same keep-or-drop decision for a trace. */
export function traceRatio(traceId: string): number {
  return createHmac("sha256", "sampling").update(traceId).digest().readUInt32BE(0) / 2 ** 32;
}

/**
 * Tail sampling on a finished trace. Errors, slow traces and failed online signals are always kept; ordinary traces are
 * kept when their trace ratio is below the rate.
 */
export function keepTrace(spans: SpanRecord[], policy: SamplingPolicy): { keep: boolean; reason: "error" | "slow" | "signal" | "sampled" | "dropped" } {
  if (!(policy.rate >= 0 && policy.rate <= 1)) throw new RangeError("rate must be between 0 and 1");
  const root = spans.find((s) => s.parentSpanId === undefined);
  if (!root) throw new Error("no root span");
  if (spans.some((s) => s.status === "error")) return { keep: true, reason: "error" };
  if (root.durationMs >= policy.slowMs) return { keep: true, reason: "slow" };
  const failed = spans.some(
    (s) =>
      s.attributes["northbank.signal.safety_passed"] === false ||
      s.attributes["northbank.signal.citations_resolved"] === false ||
      (typeof s.attributes["northbank.signal.groundedness"] === "number" && s.attributes["northbank.signal.groundedness"] < policy.minGroundedness),
  );
  if (failed) return { keep: true, reason: "signal" };
  return traceRatio(root.traceId) < policy.rate ? { keep: true, reason: "sampled" } : { keep: false, reason: "dropped" };
}

/** Group finished spans by trace, apply tail sampling, and map the kept spans for export. */
export function exportBatch(records: SpanRecord[], policy: SamplingPolicy, options: { provider: string }): { spans: OtelSpan[]; kept: number; dropped: number; reasons: Record<string, number> } {
  const traces = new Map<string, SpanRecord[]>();
  for (const r of records) traces.set(r.traceId, [...(traces.get(r.traceId) ?? []), r]);
  const spans: OtelSpan[] = [];
  const reasons: Record<string, number> = {};
  let kept = 0;
  for (const trace of traces.values()) {
    const decision = keepTrace(trace, policy);
    reasons[decision.reason] = (reasons[decision.reason] ?? 0) + 1;
    if (!decision.keep) continue;
    kept++;
    spans.push(...trace.map((r) => toOtelSpan(r, options)));
  }
  return { spans, kept, dropped: traces.size - kept, reasons };
}

// Monitoring over time: the online signals of many traces, in fixed windows, compared with a baseline window.

/** One finished trace, summarised from its answer span: when it started, how long it took, and its online signals. */
export interface SignalRecord {
  traceId: string;
  /** The root span's start, in milliseconds. */
  timeMs: number;
  durationMs: number;
  /** The online groundedness score, 1 to 5. */
  groundedness: number;
  citationsResolved: boolean;
  safetyPassed: boolean;
}
export interface MonitorPolicy {
  /** Window length in milliseconds; windows start at the first record's time. */
  windowMs: number;
  /** A trace passes grounding when citations resolved and groundedness is at least this (1 to 5). */
  minGroundedness: number;
  /** A window with fewer records is reported but never compared, so tiny windows don't alert. */
  minSamples: number;
  /** Alert when a window's grounding pass rate is at least this many percentage points below the baseline's (0 to 100]. */
  maxPassRateDropPoints: number;
  /** Alert when a window's safety-block rate is at least this many percentage points above the baseline's (0 to 100]. */
  maxBlockRateRisePoints: number;
  /** Optional: alert when a window's p95 latency is at least this many milliseconds above the baseline's. */
  maxP95RiseMs?: number;
  /** Optional absolute floors, checked in every judged window, the baseline included: drift is otherwise relative to the baseline. */
  floors?: { minPassRatePercent?: number; maxBlockRatePercent?: number };
}
/** The most windows one call will build: a wider span of time is refused rather than allocated. */
export const MAX_WINDOWS = 10_000;
export interface WindowMetrics {
  index: number;
  startMs: number;
  endMs: number;
  samples: number;
  /** Shares in basis points (0 to 10000), so comparisons are exact integers. Null when the window is empty. */
  passRateBp: number | null;
  blockRateBp: number | null;
  /** Nearest-rank 95th percentile of durationMs. */
  p95Ms: number | null;
  status: "baseline" | "compared" | "too-small" | "no-data";
}
export type AlertKind = "invalid-input" | "baseline-too-small" | "no-comparison" | "no-data" | "low-volume" | "grounding-drop" | "safety-rise" | "latency-rise" | "floor-breach";
export interface Alert {
  window: number | null;
  kind: AlertKind;
  reason: string;
}
export interface MonitorResult {
  windows: WindowMetrics[];
  alerts: Alert[];
}

const pct = (bp: number) => `${(bp / 100).toFixed(1)}%`;
const pts = (bp: number) => `${(bp / 100).toFixed(1)} points`;
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const own = (o: Record<string, unknown>, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Every problem with the policy, in plain words. */
function policyProblems(policy: unknown): string[] {
  if (!isObj(policy)) return ["the policy must be an object"];
  const p: string[] = [];
  const windowMs = own(policy, "windowMs");
  if (!(finite(windowMs) && Number.isInteger(windowMs) && windowMs > 0)) p.push("windowMs must be a positive integer");
  const minSamples = own(policy, "minSamples");
  if (!(finite(minSamples) && Number.isInteger(minSamples) && minSamples >= 1)) p.push("minSamples must be an integer of at least 1");
  const g = own(policy, "minGroundedness");
  if (!(finite(g) && g >= 1 && g <= 5)) p.push("minGroundedness must be from 1 to 5");
  for (const key of ["maxPassRateDropPoints", "maxBlockRateRisePoints"]) {
    const v = own(policy, key);
    if (!(finite(v) && v > 0 && v <= 100)) p.push(`${key} must be more than 0 and at most 100`);
  }
  const p95 = own(policy, "maxP95RiseMs");
  if (p95 !== undefined && !(finite(p95) && p95 > 0)) p.push("maxP95RiseMs, when set, must be a positive number");
  const floors = own(policy, "floors");
  if (floors !== undefined) {
    if (!isObj(floors)) p.push("floors, when set, must be an object");
    else
      for (const key of ["minPassRatePercent", "maxBlockRatePercent"]) {
        const v = own(floors, key);
        if (v !== undefined && !(finite(v) && v >= 0 && v <= 100)) p.push(`floors.${key}, when set, must be from 0 to 100`);
      }
  }
  return p;
}

/** Every problem with the records, in plain words: shape, types, ranges, order and duplicates. */
function recordProblems(records: unknown): string[] {
  if (!Array.isArray(records)) return ["records must be a list"];
  if (records.length === 0) return ["there are no records: an empty feed is not a healthy one"];
  const p: string[] = [];
  const ids = new Set<string>();
  let previous = -Infinity;
  records.forEach((r: unknown, i) => {
    const at = `records[${i}]`;
    if (!isObj(r)) return void p.push(`${at} must be an object`);
    const id = own(r, "traceId");
    if (typeof id !== "string" || id === "") p.push(`${at}.traceId must be a non-empty string`);
    else if (ids.has(id)) p.push(`${at}.traceId ${id} appears twice`);
    else ids.add(id);
    const t = own(r, "timeMs");
    if (!finite(t) || t < 0) p.push(`${at}.timeMs must be a finite number of at least 0`);
    else {
      if (t === previous) p.push(`${at}.timeMs ${t} repeats the previous timestamp`);
      else if (t < previous) p.push(`${at}.timeMs ${t} is earlier than the record before it: records must be in time order`);
      previous = t;
    }
    const d = own(r, "durationMs");
    if (!finite(d) || d < 0) p.push(`${at}.durationMs must be a finite number of at least 0`);
    const g = own(r, "groundedness");
    if (!finite(g) || g < 1 || g > 5) p.push(`${at}.groundedness must be a finite number from 1 to 5`);
    for (const key of ["citationsResolved", "safetyPassed"]) if (typeof own(r, key) !== "boolean") p.push(`${at}.${key} must be true or false`);
  });
  return p;
}

const p95 = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(0.95 * sorted.length) - 1)];
};

/**
 * A windowed monitor over trace signals. Records go into fixed windows of windowMs from the first record's time. Each
 * window reports its grounding pass rate, safety-block rate and p95 latency. Window 0 is the baseline. A later window
 * with at least minSamples records is compared with it: it alerts when its pass rate is maxPassRateDropPoints or more
 * below the baseline's, its block rate maxBlockRateRisePoints or more above it, or (when maxP95RiseMs is set) its p95
 * latency that many milliseconds or more above it.
 *
 * A non-empty window with fewer than minSamples records raises a low-volume alert and is not compared on its own.
 * Pooling: consecutive low-volume windows are pooled until the pool reaches minSamples, and the pool is compared with
 * the baseline as one window (the alert names the windows it covers); an empty window or a window with enough samples
 * ends the pool, and a pool still short of minSamples when it ends is not compared. An empty window raises a no-data
 * alert, because silence is not health, and a feed with no window after the baseline raises no-comparison. When floors
 * are set, the baseline, every compared window and every compared pool also alert as floor-breach when below
 * minPassRatePercent or above maxBlockRatePercent.
 *
 * Inputs are validated fail-closed: only own properties are read, every field is type-checked, and non-finite numbers,
 * out-of-range values, an empty feed, unsorted or repeated timestamps, duplicate trace ids and a span of more than
 * MAX_WINDOWS windows (counted before anything is allocated) are refused. Any refusal, or a baseline smaller than
 * minSamples, returns no windows and alerts that say why. It never throws, and the same input always gives the same output.
 */
/**
 * The policy's own fields, each read once into a plain object. monitorSignals checks this copy and reads only it, so a
 * getter that returns one value to the check and another to the comparison can't skip a check.
 */
function policySnapshot(policy: unknown): unknown {
  if (!isObj(policy)) return policy;
  const copy: Record<string, unknown> = {};
  for (const key of ["windowMs", "minGroundedness", "minSamples", "maxPassRateDropPoints", "maxBlockRateRisePoints", "maxP95RiseMs"]) {
    const v = own(policy, key);
    if (v !== undefined) copy[key] = v;
  }
  const floors = own(policy, "floors");
  if (isObj(floors)) {
    const f: Record<string, unknown> = {};
    for (const key of ["minPassRatePercent", "maxBlockRatePercent"]) {
      const v = own(floors, key);
      if (v !== undefined) f[key] = v;
    }
    copy.floors = f;
  } else if (floors !== undefined) copy.floors = floors;
  return copy;
}

export function monitorSignals(records: SignalRecord[], input: MonitorPolicy): MonitorResult {
  try {
    const policy = policySnapshot(input) as MonitorPolicy;
    const problems = [...policyProblems(policy), ...recordProblems(records)];
    if (problems.length) return { windows: [], alerts: problems.map((reason) => ({ window: null, kind: "invalid-input", reason })) };
    const first = records[0].timeMs;
    const last = records[records.length - 1].timeMs;
    // Count the windows arithmetically before allocating anything.
    const count = Math.floor((last - first) / policy.windowMs) + 1;
    if (!(count <= MAX_WINDOWS))
      return { windows: [], alerts: [{ window: null, kind: "invalid-input", reason: `the records span ${count} windows of ${policy.windowMs} ms, more than MAX_WINDOWS (${MAX_WINDOWS}): use a longer windowMs or a shorter range` }] };
    const buckets: SignalRecord[][] = Array.from({ length: count }, () => []);
    for (const r of records) buckets[Math.floor((r.timeMs - first) / policy.windowMs)].push(r);
    const metrics = (rs: SignalRecord[]) => {
      const n = rs.length;
      const passed = rs.filter((r) => r.citationsResolved && r.groundedness >= policy.minGroundedness).length;
      const blocked = rs.filter((r) => !r.safetyPassed).length;
      return { samples: n, passRateBp: n ? Math.round((passed * 10000) / n) : null, blockRateBp: n ? Math.round((blocked * 10000) / n) : null, p95Ms: n ? p95(rs.map((r) => r.durationMs)) : null };
    };
    const windows: WindowMetrics[] = buckets.map((rs, index) => {
      const m = metrics(rs);
      return {
        index,
        startMs: first + index * policy.windowMs,
        endMs: first + (index + 1) * policy.windowMs,
        ...m,
        status: index === 0 ? "baseline" : m.samples === 0 ? "no-data" : m.samples < policy.minSamples ? "too-small" : "compared",
      };
    });
    const base = windows[0];
    if (base.samples < policy.minSamples)
      return { windows: [], alerts: [{ window: 0, kind: "baseline-too-small", reason: `the baseline window has ${base.samples} records, fewer than minSamples (${policy.minSamples}): nothing can be compared` }] };
    const alerts: Alert[] = [];
    const drop = Math.round(policy.maxPassRateDropPoints * 100);
    const rise = Math.round(policy.maxBlockRateRisePoints * 100);
    const floors = policy.floors;
    const checkFloors = (label: string, window: number, m: { passRateBp: number | null; blockRateBp: number | null }) => {
      if (!floors) return;
      if (floors.minPassRatePercent !== undefined && m.passRateBp! < Math.round(floors.minPassRatePercent * 100))
        alerts.push({ window, kind: "floor-breach", reason: `${label} grounding pass rate ${pct(m.passRateBp!)} is below the floor of ${pct(Math.round(floors.minPassRatePercent * 100))}` });
      if (floors.maxBlockRatePercent !== undefined && m.blockRateBp! > Math.round(floors.maxBlockRatePercent * 100))
        alerts.push({ window, kind: "floor-breach", reason: `${label} safety-block rate ${pct(m.blockRateBp!)} is above the ceiling of ${pct(Math.round(floors.maxBlockRatePercent * 100))}` });
    };
    const compare = (label: string, window: number, m: ReturnType<typeof metrics>) => {
      const d = base.passRateBp! - m.passRateBp!;
      if (d >= drop) alerts.push({ window, kind: "grounding-drop", reason: `${label} grounding pass rate ${pct(m.passRateBp!)} is ${pts(d)} below the baseline's ${pct(base.passRateBp!)} (alert at ${pts(drop)}; ${m.samples} records)` });
      const r = m.blockRateBp! - base.blockRateBp!;
      if (r >= rise) alerts.push({ window, kind: "safety-rise", reason: `${label} safety-block rate ${pct(m.blockRateBp!)} is ${pts(r)} above the baseline's ${pct(base.blockRateBp!)} (alert at ${pts(rise)}; ${m.samples} records)` });
      if (policy.maxP95RiseMs !== undefined && m.p95Ms! - base.p95Ms! >= policy.maxP95RiseMs)
        alerts.push({ window, kind: "latency-rise", reason: `${label} p95 latency ${m.p95Ms} ms is ${m.p95Ms! - base.p95Ms!} ms above the baseline's ${base.p95Ms} ms (alert at ${policy.maxP95RiseMs} ms; ${m.samples} records)` });
      checkFloors(label, window, m);
    };
    checkFloors("the baseline window", 0, base);
    if (windows.length === 1) alerts.push({ window: null, kind: "no-comparison", reason: "every record is in the baseline window, so nothing is compared: use a shorter windowMs or a longer range" });
    let pool: number[] = [];
    for (const w of windows.slice(1)) {
      if (w.status !== "too-small") pool = [];
      if (w.status === "no-data") alerts.push({ window: w.index, kind: "no-data", reason: `window ${w.index} has no records: telemetry may have stopped` });
      if (w.status === "compared") compare(`window ${w.index}`, w.index, w);
      if (w.status !== "too-small") continue;
      alerts.push({ window: w.index, kind: "low-volume", reason: `window ${w.index} has ${w.samples} records, fewer than minSamples (${policy.minSamples}): it is pooled with the next small windows, not compared alone` });
      pool.push(w.index);
      const pooled = pool.flatMap((i) => buckets[i]);
      if (pooled.length >= policy.minSamples) {
        compare(`windows ${pool[0]}-${w.index} (pooled)`, w.index, metrics(pooled));
        pool = [];
      }
    }
    return { windows, alerts };
  } catch (e) {
    let detail = "an unreadable value";
    try {
      if (e instanceof Error && typeof e.message === "string") detail = e.message;
    } catch {
      // keep the generic detail
    }
    return { windows: [], alerts: [{ window: null, kind: "invalid-input", reason: `input could not be read: ${detail}` }] };
  }
}
