# Observability: traces, token attributes and safe logs

> **Cost notice.** This step is offline: it uses deterministic fakes, makes no Azure or model calls and costs nothing.

## Concept

"The assistant is slow" and "the bill doubled" are only answerable if every request leaves a **trace**: a tree of **spans**, one per stage — retrieve, rerank, each model call, validation — with timings and attributes. With traces you can see that P95 is dominated by a second model call, or that one tenant sends 8,000-token prompts.

Why a senior engineer cares: step 11.2 (Monitoring and operations) reads the search service's own logs. An AI service also needs traces across retrieval and model calls, and those traces must not become the leak that redaction (step A2.2, PII detection and redaction) prevents.

## Theory

- A **trace** is one request; each **span** has a `traceId`, its own `spanId`, the `parentSpanId` of the stage that called it, start/end times and a status.
- Model calls carry token counts and the model name. Use the **OpenTelemetry GenAI semantic conventions** (`gen_ai.request.model`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`) so any backend — Azure Monitor / Application Insights, Jaeger, Grafana — understands them.
- Errors are recorded on the span by **type**, not by message (messages often echo inputs).

Telemetry is also the most common place sensitive data leaks: prompts, completions, request headers and customer identifiers end up in a log store with broad read access and long retention. **Structured logs** with an **allow-list** are the safe default: only named fields are written; user IDs are **pseudonymised** with **HMAC-SHA-256 and a secret key** (kept in a key vault, never in code or logs) so you can still count and correlate per user without storing the identity; emails, IBAN-like strings and long digit runs in free text are masked; long strings are truncated. Why HMAC and not a salted hash: user IDs come from a small, guessable space, so anyone who reads the logs and knows the salt can hash every candidate ID and reverse the mapping; without the key they cannot. Pseudonymised data is still **personal data** under GDPR — it reduces risk, it does not remove obligations. Dropped field *names* are recorded so missing data is visible, without their values.

The tracer here is a tiny stand-in for the OpenTelemetry API with an injected clock and ID generator, so the tests are deterministic.

**Exporting traces.** The spans go to an OpenTelemetry exporter. For Application Insights, that's the Azure Monitor OpenTelemetry distro (`@azure/monitor-opentelemetry` in Node.js). Foundry tracing reads the same Application Insights resource once it's connected to the project. Three rules decide what leaves the process:

1. **GenAI attributes on every model span.** A model call is a `CLIENT` span with `gen_ai.operation.name` (`chat` or `embeddings`; retrieval tools use `execute_tool`), `gen_ai.provider.name` (for example, `azure.ai.openai`), `gen_ai.request.model` and the usage token counts. Backends group latency, tokens and cost by these names.
2. **No content.** Prompts and replies travel in `gen_ai.input.messages`, `gen_ai.output.messages` and `gen_ai.system_instructions` only when content recording is on. The Azure SDKs leave it off by default (`OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT=false`), and Foundry's guidance is to keep it off in production, because trace data is readable by anyone with Log Analytics Reader on the workspace. The exporter here enforces that with an allow-list. Content attributes are never sent, and any other attribute that isn't on the list is dropped and counted in `droppedAttributesCount`. An error is exported as `error.type`, never as its message.
3. **Sampling that keeps what matters.** Application Insights samples to control cost. The distro's default is rate-limited sampling at five traces a second, and a fixed percentage (for example 10%) is the alternative. Both decide when a trace starts, before anyone knows whether it will fail. **Tail sampling** decides on the finished trace: keep every error, every trace whose root span is slow, and every trace whose online signals failed, then keep a fixed share of the ordinary ones. Base the share on a hash of the trace ID, so every service makes the same decision and no trace arrives half-sampled. In production this runs in an OpenTelemetry Collector's tail-sampling processor, or in a span processor that buffers each trace.

**Online grounding and safety signals.** Put cheap signals on the answer span as attributes: a groundedness score from citation resolution (step 8.1), whether every cited label resolved, and whether the safety checks passed (step 6.4). Alerts can fire on them, and tail sampling keeps every trace where they fail. Foundry's continuous evaluation can then run LLM-judge evaluators, such as groundedness and the safety evaluators, on a sample of the production traces in the same Application Insights resource. The online signals cover every request at no model cost, and the judges add depth on a sample.

**Monitoring over time.** One trace says how one request went. Drift is a change in the share of good requests over time, so a monitor groups traces into windows and compares each window with a baseline. `monitorSignals` puts the online signals into fixed windows (an hour, say) and reports, per window, the grounding pass rate, the safety-block rate and the p95 latency. Window 0 is the baseline, and the alert rule is stated plainly. A later window alerts when its pass rate is at least `maxPassRateDropPoints` percentage points below the baseline's, when its block rate is `maxBlockRateRisePoints` points above, or when its p95 is `maxP95RiseMs` above. A window with fewer than `minSamples` records raises a low-volume alert and isn't compared on its own, because three requests can't show a trend. Consecutive small windows are pooled until the pool reaches `minSamples`, so a slow fade into low traffic is still compared. Size `windowMs` so that normal traffic fills `minSamples` in one window, or almost every window raises a low-volume alert instead of being compared. An empty window alerts, because silence is not health, and so does a feed with no window after the baseline. Drift is relative to the baseline: an equally bad window after a bad baseline doesn't alert unless `floors` (an absolute minimum pass rate and maximum block rate) are set, and floors are checked in the baseline too. The monitor builds at most `MAX_WINDOWS` windows and refuses a wider span before allocating anything. Inputs are validated fail-closed, and the monitor never throws. A malformed record, a repeated or out-of-order timestamp or a too-small baseline produces an alert with its reason, never a quiet "no alerts".

In Azure, the same ideas run on the service side. Foundry's continuous evaluation scores agent responses as they complete, and scheduled evaluation runs on a fixed schedule over recent traces or a fixed set of queries ([Set up continuous and scheduled evaluation](https://learn.microsoft.com/en-us/azure/foundry/observability/how-to/continuous-scheduled-evaluation)). The Agent Monitoring Dashboard shows token usage, latency, run success rate and evaluation scores over a time range. Its evaluation alerts (preview) cover latency, token usage, evaluation scores and red-team findings, and the data lives in the connected Application Insights resource, whose retention and billing apply ([Agent Monitoring Dashboard](https://learn.microsoft.com/en-us/azure/foundry/observability/how-to/how-to-monitor-agents-dashboard)). Azure Monitor alert rules turn a query or metric into a notification. A log search alert is billed by how often its query runs, and a metric alert by the number of time series it monitors ([Choose the right type of alert rule](https://learn.microsoft.com/en-us/azure/azure-monitor/alerts/alerts-types)). Log ingestion is the largest part of Azure Monitor charges for most customers ([Azure Monitor cost and usage](https://learn.microsoft.com/en-us/azure/azure-monitor/fundamentals/cost-usage)). This step runs offline on fixtures: it exports nothing to Application Insights and creates no alert rule, because both are billed and would need the course's cost notice and the owner's approval.

**In production.** Replace the stand-in with `@opentelemetry/api` and the Azure Monitor distro, run the sampling rules in a Collector tail-sampling processor, and emit per-tenant cost metrics from the token attributes (Module 11). Metrics are never sampled, so counts and costs stay exact while traces are sampled. Rotate the HMAC key and document how that breaks correlation across the rotation. Use step A2.2's full detector instead of `maskFreeText` for free text.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Monitor agents with the Agent Monitoring Dashboard](https://learn.microsoft.com/en-us/azure/foundry/observability/how-to/how-to-monitor-agents-dashboard) · how-to · about 20 min · to go deeper. Token usage, latency, run success and evaluation scores read from the same Application Insights traces.
<!-- learn:end -->

## Check questions

```question
prompt: "An auditor asks which documents and model version produced a specific answer six months ago, and your privacy officer says prompts must not be retained. How do you satisfy both?"
answer: "Log document ids and versions, prompt and model versions as attributes, and pseudonymous user ids (HMAC with a managed key), not text. Keep audit events and debug traces on separate retention, with sampling for debug."
explanation: >-
  Provenance needs identifiers, not content.
```

```question
prompt: "Why record errors on a span by type rather than by message?"
options:
  - "Types are shorter"
  - "Messages often echo inputs, so they leak data; types still group failures"
  - "Backends reject messages"
  - "Messages are always empty"
answer: "Messages often echo inputs, so they leak data; types still group failures"
explanation: >-
  Allow-list what telemetry writes; everything else is dropped or masked.
```

```question
prompt: "Why pseudonymise user ids with HMAC-SHA-256 and a secret key rather than a plain hash?"
answer: "User ids come from a small, guessable space, so an unkeyed hash can be reversed by hashing candidates. With a secret key you can still count and correlate per user without exposing who the user is."
explanation: >-
  Keep the key in a key vault, never in code or logs.
```

```question
prompt: "Application Insights is set to fixed-percentage sampling at 10%. An incident review finds that nine in ten failed requests have no trace. Why, and what do you change?"
answer: "Head sampling decides when a trace starts, before anyone knows it will fail, so it drops 90% of failures too. Sample on the finished trace instead: keep every error, slow trace and failed online signal, then 10% of the rest, with the decision based on a trace-ID hash so every service agrees."
explanation: >-
  In production the tail decision runs in an OpenTelemetry Collector or a buffering span processor.
```

```question
prompt: "A developer turns on GenAI content recording to debug an answer and forgets to turn it off. What leaks, and what stops it at export?"
answer: "Prompts, replies and system instructions in gen_ai.input.messages, gen_ai.output.messages and gen_ai.system_instructions, readable by anyone with Log Analytics Reader on the workspace. An exporter allow-list that never sends content attributes, and drops and counts any other unlisted one, stops it whatever the SDK setting is."
explanation: >-
  Defence in depth: the SDK default is off, and the export path doesn't depend on that default.
```

## Hands-on

Implement in `index.ts`:

- `createTracer({ now, newId })` → `{ startSpan, finished }`. `startSpan(name, { parent, attributes })` takes the parent's `traceId` or a new ID (generated before the span ID), a new `spanId`, and `startMs = now()`. A span's `setAttribute` is ignored after it ends; `recordError(error)` sets status `"error"` and `error` to the error's `name`; `end()` records `{ traceId, spanId, parentSpanId?, name, startMs, endMs, durationMs, status, error?, attributes }` once (omit `parentSpanId` and `error` when absent). `finished()` returns records in the order spans ended.
- `withSpan(tracer, name, parent, fn)` — start a child span, `await fn(span)`, record the error and rethrow on failure, always end the span.
- `summariseTrace(spans, traceId)` → `{ totalMs, inputTokens, outputTokens, llmCalls, slowestChild, errors }` for that trace only: `totalMs` is the root span's duration (throw "no root span" if missing); tokens are summed from the `GEN_AI` attributes; `llmCalls` counts spans with a model attribute; `slowestChild` is the name of the longest non-root span.
- `pseudonymise(value, key)` — the first 16 hex characters of HMAC-SHA-256 of `value` keyed with `key` (`createHmac` from `node:crypto`); throw if the key is empty.
- `safeLogRecord(event, fields, { allow, pseudonymise, key, maxLength = 200 })` — start with `{ event }`; pseudonymise string fields listed in `pseudonymise`; copy allow-listed numbers and booleans; copy allow-listed strings through `maskFreeText` (given: `[EMAIL]`, `[IBAN]`, `[NUMBER]`), then truncated to `maxLength`; drop everything else (including allow-listed objects) and, if anything was dropped, add `droppedFields` with the sorted names joined by commas.

- `toOtelSpan(record, { provider })` → the OpenTelemetry span: only allow-listed attributes, never content attributes, and `droppedAttributesCount` for the rest. Model spans are `CLIENT` spans with `gen_ai.operation.name` (`embeddings` when there are input tokens and no output tokens, otherwise `chat`) and `gen_ai.provider.name`. Error spans get status `ERROR` and `error.type`. Times are in Unix nanoseconds.
- `attachSignals(span, { groundedness, citationsResolved, safetyPassed })`: the online signals as `northbank.signal.*` attributes. Groundedness must be from 1 to 5.
- `traceRatio(traceId)`, `keepTrace(spans, { rate, slowMs, minGroundedness })` and `exportBatch(records, policy, { provider })`: tail sampling that always keeps errors, slow traces and failed signals, keeps ordinary traces when their trace ratio is below the rate, and exports every span of a kept trace.
- `monitorSignals(records, policy)`: the windowed monitor. It reports pass rate, block rate and p95 per window, and raises drift alerts against the baseline window with a minimum sample size. Small windows raise low-volume alerts and are pooled, and optional floors catch a bad baseline. Empty windows, a feed with nothing after the baseline, a too-small baseline, more than `MAX_WINDOWS` windows and invalid input all raise alerts with plain reasons. It never throws, and `monitor.test.ts` includes a seeded property test.

## Recap and next

You can trace requests with OpenTelemetry GenAI attributes, export them without content, tail-sample so every error and slow trace is kept, put online grounding and safety signals on the answer span, log through an allow-list with pseudonymised ids and masking, and design telemetry that serves both audit and privacy. You can also monitor those signals over time, in windows against a baseline, with drift alerts that state their rule and refuse to stay silent on bad input. **Next:** step A2.8 (Release safety: canary, shadow and rollback) releases changes safely.
