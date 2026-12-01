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

Look up models and approvals with `Object.hasOwn`, so a name such as `constructor` or `__proto__` never resolves to something inherited.

The tests check that the router picks correctly, falls back and asks to clarify, that tools aren't shared across roles and another role's tool is refused, and that approval is still required: per call, once, by the user with the nonce, not spendable by another user, and not transferable between specialists. They also check that the pipeline runs in order and passes outputs forward, that the fan-out starts every participant together and merges in a fixed order, that a slow participant times out and a failing one doesn't stop the others, and that in both orchestrations a side effect without the user's approval is paused or refused, even when an earlier stage or the message claims approval.

## Recap and next

You can put a router in front of specialist agents, or run them as a sequential pipeline or a concurrent fan-out with a timeout and a deterministic merge, keep each role's tools to itself, and make every side effect pass one approval gate that a route, a handoff, an earlier stage or memory text can't bypass. You can say when group chat or Magentic fits instead. **Next:** step 10.6 (Recap: what we learned) goes back over the module, step by step, with what changes in production. Then Module 11 sizes, monitors and shuts down the service, starting with step 11.1 (Capacity and cost).
