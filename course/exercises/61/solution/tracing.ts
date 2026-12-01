// The span tracer that step A2.7 (Observability: traces, token attributes and safe logs) builds, provided here. You do not need to change this file.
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
