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
  // TODO: return a tracer whose spans inherit the parent's traceId, record start/end from now(), and are kept in finished() in end order.
  throw new Error("Not implemented: createTracer");
}

export async function withSpan<T>(tracer: Tracer, name: string, parent: Span | undefined, fn: (span: Span) => Promise<T>): Promise<T> {
  // TODO: start a child span, run fn, record the error on failure (and rethrow), always end the span.
  throw new Error("Not implemented: withSpan");
}

export function summariseTrace(spans: SpanRecord[], traceId: string): TraceSummary {
  // TODO: for one trace: root duration, summed GEN_AI token attributes, spans with a model attribute, slowest non-root span, error count.
  throw new Error("Not implemented: summariseTrace");
}

/**
 * HMAC-SHA-256 keyed with a secret held in a key vault, truncated to 16 hex characters. A plain or salted hash of a
 * guessable ID (u-0001…u-9999) can be reversed by anyone who knows the salt by hashing every candidate; without the
 * key that enumeration is impossible. The output is still personal data under GDPR (pseudonymised, not anonymised).
 */
export function pseudonymise(value: string, key: string): string {
  // TODO: first 16 hex characters of HMAC-SHA-256(key, value); throw on an empty key.
  throw new Error("Not implemented: pseudonymise");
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
  // TODO: keep only allow-listed primitives, pseudonymise listed IDs, mask free text, truncate strings, list dropped keys.
  throw new Error("Not implemented: safeLogRecord");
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
  // TODO: copy only attributes in EXPORT_ALLOW and not in CONTENT_ATTRIBUTES; count the rest in droppedAttributesCount.
  // TODO: a span with GEN_AI.model is a model call (kind CLIENT): default gen_ai.operation.name to "embeddings" when it has
  // TODO: input tokens and no output tokens, else "chat"; default gen_ai.provider.name to options.provider. Other spans: INTERNAL.
  // TODO: an error span gets error.type (its error name) and status ERROR. Times: ms × 1,000,000 as strings; parentSpanId only if set.
  throw new Error("Not implemented: toOtelSpan");
}

/** Put the online grounding and safety signals on the answer span, where continuous evaluation and alerts can read them. */
export function attachSignals(span: Span, signals: OnlineSignals): void {
  // TODO: groundedness outside 1–5 → RangeError. Set northbank.signal.groundedness, .citations_resolved and .safety_passed.
  throw new Error("Not implemented: attachSignals");
}

/** A deterministic number in [0, 1) from the trace ID, so every service makes the same keep-or-drop decision for a trace. */
export function traceRatio(traceId: string): number {
  // TODO: the first four bytes of HMAC-SHA-256("sampling", traceId) as an unsigned integer, divided by 2^32.
  throw new Error("Not implemented: traceRatio");
}

/**
 * Tail sampling on a finished trace. Errors, slow traces and failed online signals are always kept; ordinary traces are
 * kept when their trace ratio is below the rate.
 */
export function keepTrace(spans: SpanRecord[], policy: SamplingPolicy): { keep: boolean; reason: "error" | "slow" | "signal" | "sampled" | "dropped" } {
  // TODO: rate outside 0–1 → RangeError; no root span → throw. In order: any error span → "error"; root at least slowMs → "slow";
  // TODO: safety_passed false, citations_resolved false or groundedness below minGroundedness → "signal";
  // TODO: otherwise "sampled" when traceRatio(traceId) < rate, else "dropped" (keep false).
  throw new Error("Not implemented: keepTrace");
}

/** Group finished spans by trace, apply tail sampling, and map the kept spans for export. */
export function exportBatch(records: SpanRecord[], policy: SamplingPolicy, options: { provider: string }): { spans: OtelSpan[]; kept: number; dropped: number; reasons: Record<string, number> } {
  // TODO: group by traceId (first-seen order), count each keepTrace reason, and map every span of a kept trace with toOtelSpan.
  throw new Error("Not implemented: exportBatch");
}
