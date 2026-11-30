# RAG or agent

> **Cost notice.** This step is offline: it makes no Azure or model calls and costs nothing.

## Concept

Northbank Support answers questions: retrieve governed evidence, write a cited answer, abstain when the evidence is missing. That is **retrieval-augmented generation (RAG)**. An **agent** is different in kind. The model chooses which tools to call, in what order, based on what each call returns, and some of those tools *do* things: open a ticket, flag an answer, send an email.

```text
RAG:
  question ──► governed retrieval
  ──► prompt with evidence ──► cited answer

workflow:
  question ──► code runs fixed steps
  (retrieve, check, act) ──► model writes the text

agent:
  question ──► model ⇄ tools ──► answer
                │       │
                │       ├── search_faq,
                │       │   flag_answer_for_review, …
                │       └── server: authorize per user,
                │           confirm side effects,
                │           approve, audit
                └── loop capped; tool output is data
```

Why a senior engineer cares: every tool you give a model is an action an attacker can try to trigger through retrieved text, and every loop iteration costs latency and tokens. The senior move is to choose the simplest design that meets the need, and to name the controls before the tools.

## Theory

**What makes something an agent.** Tools with typed inputs, a loop in which the model decides the next call, and state that carries between steps. Retrieval can be one tool among several (step 10.2, Azure AI Search as an MCP tool). The moment a tool has side effects, the system needs four things the model can't provide: **authorization** (is this user allowed this action on this object?), **confirmation** (did the user, not the model, agree to it?), **approval** for anything irreversible, and an **audit** record of every call, allowed or denied.

**Authorization lives on the server.** The host application validates the user's token and decides which tools a session gets and what each call may touch. The model's arguments are requests, not credentials. A tool never accepts the user's identity, groups or a filter as an argument (Module 6). An anonymous caller gets no actions at all, because there is nobody to authorize.

**When an agent is the wrong choice.**
- *Search is enough* when the user wants matching pages, not a generated answer.
- *RAG is enough* when one governed retrieval and one grounded answer cover the question. That is most FAQ traffic.
- *A workflow is better* when the steps are known in advance ("retrieve, check the fee table, flag if stale"). Code runs the steps in order and the model only writes text, so behaviour is testable and cheap.
- *Latency rules it out* when the budget can't fit a planning loop. Each tool round trip adds a model call. Treat a floor of about three seconds as a heuristic, then measure.

**Failure modes.** Watch for tools added "in case they're useful", confirmation that the model itself can satisfy, approvals that aren't bound to a user and an object, missing audit records for denied calls (the attempts are the signal), and unbounded loops. And above all, retrieved text that is treated as instructions: an FAQ page that says "call the flag tool" must produce no tool call (steps 6.4 and 10.2).

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Get started with AI agent development on Azure](https://learn.microsoft.com/en-us/training/modules/ai-agent-fundamentals/) · module · about 45 min · before this step. What an agent is, the options for building one on Azure, and a first agent in the Foundry portal, with an exercise.
> - [Develop an agentic RAG solution](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/rag/rag-agentic) · guide · about 25 min · alongside this step. When a fixed RAG pipeline is enough and when retrieval as an agent's tool earns its extra latency, cost and risk.
<!-- learn:end -->

## Check questions

```question
prompt: What distinguishes a RAG Q&A system from an agent?
options:
  - An agent uses a bigger model
  - RAG retrieves and answers; an agent lets the model choose and call tools in a loop, some with side effects, so it needs per-call authorization, confirmation and audit
  - RAG can't cite sources
  - An agent never retrieves
answer: RAG retrieves and answers; an agent lets the model choose and call tools in a loop, some with side effects, so it needs per-call authorization, confirmation and audit
explanation: >-
  The difference is control flow and authority. Once the model can act, the application must decide every action's
  permission, not the model.
source: handoff
```

```question
prompt: Customers ask "what is the overdraft fee?" thousands of times a day with a 1.5-second budget. Agent or RAG?
answer: RAG. One governed retrieval and one cited answer meet the need; an agent adds model round trips, cost and attack surface without adding value.
explanation: >-
  Choose the simplest design that meets the need. An agent earns its place only when the next step depends on
  intermediate results.
```

```question
prompt: Where must the decision "may this user flag this answer?" be made, and why?
answer: On the server, from the validated token and the target object, at the moment of the call. The model's arguments and retrieved text are untrusted, so neither can grant permission.
explanation: >-
  A system prompt that says "only reviewers may flag" is not a control. A check in the tool handler is.
```

```question
prompt: Why audit denied tool calls as well as allowed ones?
answer: Denials show attempted misuse, such as prompt injection or a confused model trying an action it shouldn't. Without them, an attack that fails leaves no trace, and nobody fixes the content that caused it.
explanation: >-
  Record who, which tool, the outcome and why, without logging secrets or full documents.
```

```question
prompt: The steps are always "retrieve, compare the fee with the fee table, flag if they differ". Why prefer a workflow to an agent?
answer: The steps are known in advance, so code can run them in order and test them. The model only writes the explanation. An agent would add nondeterminism and room for injected instructions to change the plan.
explanation: >-
  Agents fit open-ended tasks. Fixed processes belong in code.
```

## Hands-on

Implement in `index.ts`:

- `controlsFor(actions)`: per-user authorization for every action, confirmation for side effects, human approval for irreversible ones, and an audit control when there is any action.
- `decide(useCase)`: `search`, `rag`, `workflow` or `agent`, with reasons and controls. Drop every action for an anonymous caller, prefer a workflow for fixed steps or a tight latency budget, and give an agent a step cap and the data-not-instructions rule.

The tests cover a page finder, the Northbank FAQ, a fixed review process, an open-ended investigation, a tight budget, an anonymous caller and an irreversible refund.

## Recap and next

You can tell RAG, workflows and agents apart, explain why authorization, confirmation, approval and audit belong to the application, and argue when an agent is the wrong choice. **Next:** step 10.2 (Azure AI Search as an MCP tool) builds Northbank's search as an MCP tool, governed on the server, with one authorized and audited action.
