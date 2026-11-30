# The tool-calling loop with step limits

> **Cost notice.** This step is offline: it uses deterministic fakes, makes no Azure or model calls and costs nothing.

## Concept

An "agent" is mostly a loop you own:

```
messages = [system, user]
repeat:
  turn = model(messages, toolDefinitions)
  if turn is a final answer: stop
  for each tool call:
    validate → run →
    append a tool message with the call's ID
```

Why a senior engineer cares: step 10.1 (RAG or agent) decides when an agent is the right design; this step is the loop that design implies. The step cap and tool-call budget are the controls step 10.1 (RAG or agent) lists, and every tool result is data the model reads, never an instruction (step 6.4, Prompt injection inside retrieved text).

## Theory

This is the reactive (ReAct-style) agent: the model decides the next action after seeing each observation. The loop is where reliability lives:

- **Every call gets a result.** Unknown tools, invalid arguments and exceptions become `isError` tool messages, so the model can recover — and the tool never runs on arguments that failed validation (step A1.1, Tool schemas and argument validation). This holds even when you stop: model APIs reject a transcript in which an assistant tool call has no matching tool message, so a run you might resume, summarise or hand to a human must answer the calls it did not execute ("Not executed: …").
- **Budgets are mandatory.** Without a step limit and a tool-call budget, a confused model loops until your bill or timeout stops it. A step is one model call; stop *before* making a call you cannot afford.
- **Loop detection.** Repeating the identical call is the commonest failure mode. Here an exact repeat stops the run; production agents may allow polling tools to repeat.
- **The model sees definitions, not implementations.** Pass name, description and schema only.
- **Model failures propagate.** A provider error is not a tool error: let the caller retry or fail the request (step A1.3, Tool errors, retries and idempotency).

`support.ts` contains the step A1.1 (Tool schemas and argument validation) validation. The model is a scripted fake, so the tests are deterministic and free.

**In production.** Run independent calls in parallel, add a wall-clock deadline and a token budget, and emit an OpenTelemetry span per step and per tool call. Step A1.3 (Tool errors, retries and idempotency) makes tool failures retryable and safe to repeat.

## Check questions

```question
prompt: "Your agent passes every demo, but in production 3% of runs hit the step limit and cost ten times the median. How do you find out why?"
answer: "Trace every turn and tool result, cluster the stuck trajectories, and look for repeated calls, tool errors the model can't act on and ambiguous descriptions. Then decide whether the limit returns a partial answer or escalates to a human."
explanation: >-
  Budgets stop the bleeding. Traces tell you which tool description or error message to fix.
```

```question
prompt: "The loop stops on a repeated call while two calls in the same turn haven't run. Why append tool messages for them?"
options:
  - "To make the transcript longer"
  - "Model APIs reject a transcript in which an assistant tool call has no matching tool message, so a run you resume, summarise or hand over must answer every call"
  - "Because the tools will run later anyway"
  - "It isn't necessary"
answer: "Model APIs reject a transcript in which an assistant tool call has no matching tool message, so a run you resume, summarise or hand over must answer every call"
explanation: >-
  "Not executed: …" keeps the transcript valid and honest about what didn't happen.
```

```question
prompt: "A provider error comes back from the model call. Should the loop turn it into an isError tool message?"
answer: "No. A model failure isn't a tool result. Let it propagate so the caller can retry with backoff (step A1.3, Tool errors, retries and idempotency) or fail the request."
explanation: >-
  Mixing the two hides outages as model confusion and wastes steps.
```

## Hands-on

Implement `runAgent(input, { model, tools, system, maxSteps = 8, maxToolCalls = 20 })` in `index.ts`:

- start the transcript with `{ role: "system", content: system }` and `{ role: "user", content: input }`;
- each step calls `model({ messages, tools })` once, with a **copy** of the transcript and tool definitions containing only `name`, `description` and `inputSchema`;
- a `final` turn → append `{ role: "assistant", content: text }` and stop with `stopReason: "final"` and `text`;
- a `tool_calls` turn → append `{ role: "assistant", content: text ?? "", toolCalls: calls }`, then for each call in order:
  - if an identical call (same name and same `arguments` string) already ran in this run → stop with `"repeated-call"`; if `maxToolCalls` calls already ran → stop with `"max-tool-calls"`. Before stopping, append an `isError` tool message for this call **and every later call in the turn**, with content `Not executed: repeated call` or `Not executed: tool-call budget exhausted`;
  - otherwise count it and append `{ role: "tool", toolCallId, name, content, isError }`: the `parseToolCall` message for an invalid call (the tool does not run); the result (strings as-is, anything else `JSON.stringify`, with `undefined` sent as `null`) on success; `Tool error: <message>` if `run` throws;
- after `maxSteps` model calls without a final answer → stop with `"max-steps"`;
- return `{ stopReason, text, messages, steps, toolCalls }`; errors thrown by the model propagate.

## Recap and next

You can write the tool-calling loop an agent needs: validated calls, a result for every call, a step limit, a tool-call budget, loop detection and honest stop reasons. **Next:** step A1.3 (Tool errors, retries and idempotency) makes tool failures retryable and side effects safe to repeat.
