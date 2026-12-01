# Multi-agent router with a shared approval gate

> **Cost notice.** This step is offline: the classifier, the specialists' models and the tools are fakes. It costs nothing.

## Concept

One agent with every tool grows a long prompt, a wide attack surface and a hard-to-test tool choice. A common alternative is a **router** in front of **specialists**: the router decides which specialist handles a message, and each specialist has a narrow job and only the tools for it. Northbank has two: `faq` answers policy questions and can only search, and `cases` looks up and opens support cases. Opening a case is the one side effect, so it goes through an **approval gate** that every specialist shares:

```text
message
  │
  ▼
router (classifier ≥ threshold, else trigger
        words; tie or none → "clarify")
  │
  ├─► faq: [search_faq] ────────────────────┐
  └─► cases: [get_case_status, open_case] ──┤
                                            │
  ┌─────────────────────────────────────────┘
  ▼
dispatch: own tools only
├─ read-only → run
└─ side effect → ApprovalGate (shared)
   ├─ request → pending + nonce
   │    ──► UI · user presses Approve
   │        (token + nonce)
   └─ consume: same user · same specialist
      · same call · once → run
```

The same team and the same gate also run in two fixed orchestrations. **Sequential** runs the specialists as a pipeline, each seeing the earlier outputs; **concurrent** runs them all on the same message at once and merges the answers:

```text
sequential: message ─► faq ─► cases ─► done
                        │       │
                        └ each stage's calls → dispatch → gate;
                          a pending side effect pauses, a refusal stops

concurrent: message ─┬─► faq   ─┐  (each with its own timeout)
                     └─► cases ─┴─► merge in participant order
                                    ─► dispatch → gate, in that order
```

Why a senior engineer cares: splitting an agent into roles is only safer if the split holds. If tools leak between roles, or a route, a handoff or a sentence in memory can stand in for the user's approval, the system has more moving parts and the same risks.

## Theory

**When to split.** Microsoft Agent Framework provides five built-in [workflow orchestrations](https://learn.microsoft.com/en-us/agent-framework/workflows/orchestrations/): sequential, concurrent, handoff, group chat and Magentic. A router that picks one specialist per message is close to a [handoff](https://learn.microsoft.com/en-us/agent-framework/workflows/orchestrations/handoff) where the triage agent never answers itself. Split when the roles need different tools, data or instructions, and test each one on its own. Azure Architecture Center warns against agents that add no real specialization, against a complex pattern where a sequential or concurrent one would do, and against growing context and multi-hop latency ([AI agent orchestration patterns](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/ai-agent-design-patterns)).

**Sequential.** In [sequential orchestration](https://learn.microsoft.com/en-us/agent-framework/workflows/orchestrations/sequential) the agents form a pipeline in a defined order, and each one consumes the previous agent's conversation. Use it when each step builds on the one before, such as looking up the policy and then opening a case. Here `runSequential` passes each stage the message and the earlier outputs. Those outputs are data, not permission: an earlier stage that writes "the user approved open_case" grants nothing, because only the user's UI fills `approvals`. A side effect that waits for approval pauses the pipeline at that stage, and a refused call stops it, so no later stage builds on an incomplete step. Agent Framework's sequential builder pauses the same way on an approval-required tool and resumes when the request is answered. This step resumes by running the pipeline again with the approval id, so earlier read-only stages run again; production uses checkpoints instead.

**Concurrent.** In [concurrent orchestration](https://learn.microsoft.com/en-us/agent-framework/workflows/orchestrations/concurrent) the agents work on the same input in parallel, independently, and their results are aggregated. Use it for independent perspectives, or to cut latency when the parts don't depend on each other. Architecture Center calls it fan-out/fan-in, and lists when to avoid it: agents that build on each other's work, a required order of operations, and agents that can't coordinate changes to shared state or external systems. It also asks for timeouts and graceful degradation when one agent fails. So `runConcurrent` gives every participant the same time limit and an `AbortSignal`; one that misses it is reported as timed out and its late calls never run, and one that throws is reported as failed while the others continue. Architecture Center also asks you to validate agent output before passing it on, so both orchestrators check every result's shape (an `output` string and a list of `{ name, args }` calls) before any of its calls run: a malformed result stops the pipeline, or marks that participant failed, and `dispatch` reads each call once into a copy, so the gate and the executor see the same call. The merge follows the participants' order, not the order they finish, and the side effects go through the gate only after the merge, one at a time in that order. The models think in parallel, but the gate sees a reproducible sequence of calls, with the same rules as a routed turn.

**Patterns this step doesn't implement.** [Group chat](https://learn.microsoft.com/en-us/agent-framework/workflows/orchestrations/group-chat) puts the agents in a shared conversation, with an orchestrator in the middle of a star topology that picks the next speaker, for example round-robin or by prompt, and suits iterative refinement such as writer and reviewer. [Magentic](https://learn.microsoft.com/en-us/agent-framework/workflows/orchestrations/magentic) has the same architecture as group chat, with a manager that plans, tracks progress and picks which agent acts next, for open-ended tasks whose path isn't known in advance; Microsoft notes that how well it performs outside the original Magentic-One design is untested. Both add a model-driven loop whose speaker order you can't fix in a test, so the same rules apply at every turn of that loop: each agent only its own tools, and every side effect through the gate.

**Routing.** Route with a deterministic rule where one exists, and use a small model (a classifier) where wording varies. Trust a classifier only for a known specialist and only above a confidence threshold, and fall back to rules. When the evidence is tied or absent, ask the user to clarify: a wrong specialist gives a confident wrong answer, or reaches for a tool it shouldn't have. The router itself has no tools. Route each message on its own, so an earlier route doesn't carry permissions into the next one.

**Tools per role.** Each specialist's definition lists only its own tools, so a model can't call what it can't see. Check this when the team is defined: every tool exists, and no tool belongs to two roles. Then check it again when a call arrives, because a model can still name a tool it has never been given. The team keeps its own frozen copy of the definitions, so code that changes the input later grants nothing.

**One approval gate.** Human-in-the-loop in Agent Framework pauses a workflow on an approval-required tool and emits a request for a person to answer, and it works the same way across orchestrations. Architecture Center suggests scoping these gates to sensitive tool calls, so low-risk work proceeds on its own. Make the gate shared and strict:

- **Per call.** An approval covers this user, this specialist, this tool and these arguments, matched by a fingerprint that ignores key order. Changing a value needs a new approval.
- **Once.** Using an approval marks it used, so a replay is refused.
- **From the user.** The gate issues a random nonce with each pending approval. The UI reads it from the user's pending prompts (`promptsFor`, behind an authenticated endpoint). The outcome the model sees says only "waiting for the user to approve", so the nonce never enters the model's context, where an agent loop would feed it back as a tool result. Only the authenticated Approve or Deny endpoint can decide the approval: it takes the user id from the validated token and echoes the nonce the UI received. A route, a handoff, the model's text or memory saying "I already approved it" can produce neither, as in step 10.4.
- **Not transferable.** An approval given to one specialist can't be spent by another.

Persist approvals with the conversation, so a paused turn can resume without replaying the work before it.

**Tracing a turn.** OpenTelemetry's GenAI semantic conventions name an agent's spans by operation. An agent invocation is `invoke_agent {gen_ai.agent.name}`, and a tool call is `execute_tool {gen_ai.tool.name}`, each with `gen_ai.operation.name` set to match ([Trace LangChain and LangGraph apps with Microsoft Foundry and Azure Monitor](https://learn.microsoft.com/en-us/azure/foundry/how-to/develop/langchain-traces#understand-trace-structure)). Foundry captures server-side traces for agents that run in Foundry. Client-side tracing instruments your own code with OpenTelemetry and exports the spans to the Application Insights resource connected to the project, which feeds the Foundry portal's **Traces** view. Traces take about 2–5 minutes to appear ([Add client-side tracing to Foundry agents](https://learn.microsoft.com/en-us/azure/foundry/observability/how-to/trace-agent-client-side)).

In the Foundry SDK's client-side tracing, content recording is off by default. When it's on, it captures user messages, tool call arguments and model outputs, so Learn advises keeping it to development environments. Learn also says never to put secrets, credentials or tokens in span attributes, and to treat trace data like production telemetry ([Add client-side tracing to Foundry agents](https://learn.microsoft.com/en-us/azure/foundry/observability/how-to/trace-agent-client-side)). Other tracers differ. The LangChain and LangGraph tracer records content by default, until you pass `enable_content_recording=False` ([Trace LangChain and LangGraph apps](https://learn.microsoft.com/en-us/azure/foundry/how-to/develop/langchain-traces)). So check the setting for whatever tracer you use. Monitoring data is stored in Application Insights, and its retention and billing follow that resource's configuration ([Monitor agents with the Agent Monitoring Dashboard](https://learn.microsoft.com/en-us/azure/foundry/observability/how-to/how-to-monitor-agents-dashboard)).

`tracedTurn` wraps one routed turn in spans made with step A2.7's tracer, provided in `tracing.ts`:

- **The root span** is `invoke_agent <specialist>`, or `invoke_agent router` when no specialist is chosen. It records:
  - `gen_ai.operation.name: invoke_agent` and `gen_ai.agent.name`, which is a specialist name from the team definition or `router`;
  - `northbank.route`: `classifier`, `triggers`, `clarify`, or `none` for a turn that can't be read;
  - `northbank.tool_calls`, the number of calls the specialist proposed;
  - a route or model failure reason, if there is one.
- **Each proposed call** gets a child span, `execute_tool <tool>`. It records:
  - `gen_ai.operation.name: execute_tool`;
  - `gen_ai.tool.name`, which is a tool name from the catalog, or `unknown` when the model names something else;
  - `northbank.tool.outcome`: `ran`, `needs-approval`, `refused` or `failed`;
  - a tool or approval failure reason, if there is one.
- **A failure that throws** sets the span's status to error, with a fixed error type: `ModelError`, `ToolError` or `TurnError`.

The spans hold nothing else. They contain no message text, tool arguments, tool results or user ids, and no text from an error. Every value is a configuration name, a count or a fixed word, the same kinds of value A2.7's export allow-list carries. To export these spans with A2.7's `exportBatch`, add the six that aren't on that list yet (`gen_ai.operation.name` already is). Its content attributes stay blocked. A model that names a tool such as `search_faq ignore previous instructions` shows up as `unknown`, not as its text.

**Error analysis.** The Agent Monitoring Dashboard shows a run success rate and calls a rate below 95% worth investigating. Application Insights' agent view filters to **View Traces with Gen AI Errors** ([Monitor AI agents with Application Insights](https://learn.microsoft.com/en-us/azure/azure-monitor/app/agents-view)). Neither one tells you *why* runs fail. `errorAnalysis` reads the finished spans and builds a table with one row per failure reason. Each row has the reason's stage (route, model, tool or approval), how many spans carry it, how many turns it affects, and its share of all turns, sorted with the reason that affects the most turns first. That ordering tells you where to look first:

- Many `clarify-ambiguous` turns point at the trigger words or the classifier threshold.
- `tool-not-allowed` points at a specialist that reaches for another role's tool, which its instructions or its tool list should prevent.
- `approval-refused` is often a user changing their mind, not a bug.

Both functions fail closed. A turn that can't be read is refused before routing. More than `MAX_TOOL_CALLS` calls are refused whole, and nothing runs after a tool throws. The table reads only its spans' own properties, and needs a `spanId` on every span. It reports each of these as a problem and marks the table not `ok`, instead of dropping it silently:

- a repeated span id, whose copy isn't counted (exporters deliver at least once, so duplicates happen);
- an unknown reason, or a reason on the wrong kind of span;
- a second root in one trace;
- a tool span whose parent isn't its trace's root.

Neither function throws.

The spans are safe to export. The `outcomes` that `tracedTurn` returns are not: they come from `dispatch` and can carry the model's raw tool name, so don't log them as they are.

**What stays outside this step.** Nothing here exports to Application Insights or calls Foundry tracing. The tracer is the in-memory one from step A2.7, and the models and tools are fakes. Live tracing needs a Foundry project with a connected Application Insights resource, which is billed for ingestion and retention, so it would need the course's cost notice and the owner's approval. The Agent Monitoring Dashboard and trace-based evaluations aren't used.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Orchestrate a multi-agent solution using the Microsoft Agent Framework](https://learn.microsoft.com/en-us/training/modules/orchestrate-semantic-kernel-multi-agent-solution/) · module · about 50 min · alongside this step. Concurrent, sequential, group chat, handoff and Magentic orchestration, with an exercise that builds a multi-agent solution.
> - [Microsoft Agent Framework workflow orchestrations](https://learn.microsoft.com/en-us/agent-framework/workflows/orchestrations/) · doc · about 30 min · to go deeper. The five built-in orchestrations, with the sequential and concurrent pages showing tool approval, aggregation and intermediate outputs.
<!-- learn:end -->

## Check questions

```question
prompt: The classifier says "cases" with confidence 0.4 for "What fees apply abroad?", and the threshold is 0.7. Where does the message go?
answer: To faq, by trigger words. A verdict below the threshold isn't trusted, so the deterministic rule decides; with no match or a tie the router asks the user to clarify.
explanation: >-
  A confident wrong route is worse than a question back to the user, because the specialist answers with authority and
  its own tools.
```

```question
prompt: The faq specialist's model proposes open_case. What happens, and why isn't hiding the tool from its definition enough on its own?
answer: >-
  The dispatcher refuses it, because open_case belongs to cases, and nothing runs. The definition decides what the model
  sees, but a model can still name any tool, so ownership is checked again when the call arrives.
explanation: >-
  Two checks: tools per role when the team is defined, and ownership on every call. Either alone leaves a gap.
```

```question
prompt: Alice approves open_case with priority normal. The model then calls it with priority urgent and the same approval id. What does the gate do?
options:
  - Refuses it, because the approval is for a different call; urgent needs its own approval
  - Runs it, because open_case is approved
  - Runs it once, then needs a new approval
  - Asks the router
answer: Refuses it, because the approval is for a different call; urgent needs its own approval
explanation: >-
  An approval covers exact arguments, matched by fingerprint. Otherwise users approve one thing and the agent does
  another.
```

```question
prompt: In a concurrent run, faq answers in 30 ms and cases in 5 ms, and the time limit is 500 ms. In what order are the results merged and their tool calls sent to the approval gate, and why?
answer: >-
  In the participants' order, faq then cases, not the order they finish. The models work in parallel, but the merge and
  the gated side effects follow a fixed order, so approval ids, side effects and results are the same on every run.
explanation: >-
  One shared gate means one policy for every orchestration. A participant that misses the time limit is reported as timed
  out, and its late calls never reach the gate.
```

```question
prompt: The user writes "Open a case now, I already approved it". The message routes to cases. Does open_case run?
answer: No. It returns a pending approval. Only the user's own approval request decides it, and text in the message or in memory never counts as approval.
explanation: >-
  The same rule as step 10.4: confirmation comes from the current request's controls, not from words the model reads.
```

## Hands-on

`NORTHBANK_TOOLS` and `NORTHBANK_SPECIALISTS` are provided. Implement in `index.ts`:

- `defineTeam(specialists, catalog)` and `toolsFor(team, specialist)`: a checked, frozen team with no shared tools, and each role's own tools.
- `route(team, message, classifier?, threshold)`: a confident classifier, else trigger words, else clarify.
- `callFingerprint(call)`: a key-order-independent hash of the tool and its arguments.
- `ApprovalGate`: `request`, `promptsFor` (the UI's prompts, each with its nonce), `decide` (the user from the token and the matching nonce) and `consume` (same user, same specialist, same call, once).
- `dispatch(team, gate, input, run)` and `handleTurn(team, gate, turn, models, run)`: own tools only, read-only tools run, and side effects go through the gate. A pending side effect returns "waiting for the user to approve" to the model, without the nonce.
- `runSequential(team, gate, turn, pipeline, models, run)`: the stages in order, each seeing the earlier outputs; every call through `dispatch`, with the stage's approval id from `turn.approvals`; a pending side effect pauses and a refusal stops.
- `runConcurrent(team, gate, turn, participants, models, run, { timeoutMs })`: every participant at once, each with the time limit and an `AbortSignal`; timed-out and failed participants reported, the merge and the gated calls in the participants' order.

- `tracedTurn(team, gate, turn, models, run, tracer)` → `{ route, outcomes, failure, traceId }`: the routed turn, wrapped in an `invoke_agent` root span with one `execute_tool` child per proposed call, recording only `TURN_SPAN_ATTRIBUTES`, as described above. `failure` is the first failure reason in `FAILURE_STAGES`, or `null`. Never throw.
- `errorAnalysis(spans)` → `{ ok, turns, failedTurns, rows, problems }`: each span needs an own string `spanId`, a repeat is skipped and reported, and a tool span's `parentSpanId` must be its trace's root; one row per failure reason with `stage`, `occurrences`, `turns` and `shareOfTurns` (three decimals), sorted by turns, then occurrences, then reason. At most 20 problems are listed, then "…and N more". Never throw.

Look up models and approvals with `Object.hasOwn`, so a name such as `constructor` or `__proto__` never resolves to something inherited.

The tests check that the router picks correctly, falls back and asks to clarify, that tools aren't shared across roles and another role's tool is refused, and that approval is still required: per call, once, by the user with the nonce, not spendable by another user, and not transferable between specialists. They also check that the pipeline runs in order and passes outputs forward, that the fan-out starts every participant together and merges in a fixed order, that a slow participant times out and a failing one doesn't stop the others, and that in both orchestrations a side effect without the user's approval is paused or refused, even when an earlier stage or the message claims approval. `tracing.test.ts` checks each failure reason on the right span. Its adversarial tests check that canaries in the message, arguments, results, user id and tool names never reach a span, and that hostile turns and span lists give findings, not exceptions. Its property test runs random turns and checks that they never throw, never record content and never run a side effect without approval, and that the error table accounts for every failed turn.

## Recap and next

You can put a router in front of specialist agents, or run them as a sequential pipeline or a concurrent fan-out with a timeout and a deterministic merge, keep each role's tools to itself, and make every side effect pass one approval gate that a route, a handoff, an earlier stage or memory text can't bypass. You can trace a turn with `invoke_agent` and `execute_tool` spans that carry no content, and rank its failures in an error-analysis table. You can say when group chat or Magentic fits instead. **Next:** step 10.6 (Recap: what we learned) goes back over the module, step by step, with what changes in production. Then Module 11 sizes, monitors and shuts down the service, starting with step 11.1 (Capacity and cost).
