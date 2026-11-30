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
