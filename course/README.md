# Senior AI Engineer Labs — Azure AI Search for apps and agents

The interactive course for this repository, run with [Icode Workshop](https://github.com/IcodeNet/Icode-workshop). It teaches one subject properly: **Azure AI Search** (documented by Microsoft as *Foundry IQ (Azure AI Search)*), and how an app, a React FAQ app and an agent use it. One project runs through it: **Northbank Support**, a governed FAQ knowledge base where only approved, in-date content may ever reach a model.

Every foundation step follows the same template: **Concept**, **Theory**, 3–5 **Check questions** with explained answers, **Hands-on** (a failing starter in `problem/`, Vitest tests and a reference solution in `solution/`) and **Recap and next**. Azure claims are checked against Microsoft Learn and cited in each lesson's Further reading.

## Prerequisites

- Node.js 22.13 or later, with npm (setup uses Corepack when present, and npx otherwise)
- Git
- For the .NET track only: the [.NET 10 SDK](https://dotnet.microsoft.com/download) or later (on an Apple Silicon Mac, use the Arm64 installer)

Modules 0–2, 7, 9 and 11 and the advanced modules use no cloud account, API key or paid service. Estimated cost: **£0**. Modules 3–6, 8 and 10 have live Azure tests (steps 3.1–3.5, 3.7, 4.3, 4.4, 5.3, 5.4, 6.1, 6.3, 8.4 and 10.3), paid while the resources exist; their offline tests are free. Every step of Modules 3–6, 8 and 10 shows a cost notice in its header (`cost` in its `lab.json`), with a link to Azure set-up and shutdown in the Actions tab. A step with live tests says the live tests cost money and the offline tests are free. Every other step in those modules, recaps included, says it runs offline and costs nothing, but the course's Azure resources bill hourly while they exist. The red cost banner appears while resources exist or may exist. See below and step 0.2 (Costs, setup and shutdown).

## Setup and run

From this `course/` directory:

```sh
npm run setup     # clones the pinned engine into .icode/engine, installs it and the course dependencies
npm run doctor    # checks Node.js and npm
npm start         # opens the workshop at http://127.0.0.1:5173 (API on 4317)
```

Choose a lesson, read it, edit **Your code**, then **Run tests**. Open **Compare** to see your code next to the solution when you are stuck. Your work and progress are stored in `.workshop/` (git-ignored), so they survive restarts; **Reset your code to the starter** (in the **⋯** menu) restores the starter and keeps a backup.

To update the course, run `git pull && npm start`. The engine is pinned by commit in `icode/engine.json`, and every course command except `npm run setup` checks `.icode/engine` against the pin before it runs. When they differ, or the checkout is missing, it prints `Updating the engine to <commit> (pinned in icode/engine.json)…` and runs the same steps as `npm run setup`. If the update cannot run (offline, or local changes in `.icode/engine`, which are never discarded), the command stops and says to run `npm run setup`. `ICODE_SKIP_ENGINE_CHECK=1` runs the engine as it is, with a warning. To use a local engine checkout instead, set `ICODE_ENGINE_DIR=/path/to/Icode-workshop`; that checkout is not checked against the pin.

## Run it in the cloud (GitHub Codespaces)

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/IcodeNet/senior-ai-engineer-labs)

`.devcontainer/devcontainer.json` at the repository root sets up a codespace with the following:

- **Tools:** Node.js 22 (with Git), the .NET 10 SDK and the Azure CLI.
- **Setup:** it runs `cd course && npm run setup` when the codespace is created.
- **Start:** each time a client attaches, `.devcontainer/start-workshop.sh` runs `npm start` here in a terminal of its own, after setup. When the workshop is already running on 5173, it says so and starts nothing. If the workshop doesn't start, run `cd course && npm start` in the terminal. Closing that terminal stops the workshop; `cd course && npm start` starts it again.
- **Ports:**
  - 5173 (**Workshop**) opens in a browser tab. If the tab doesn't open, open port 5173 from the **Ports** panel, or type its forwarded address into the browser's address bar.
  - 4318, the sandbox, is forwarded silently, because the workshop loads lesson apps and diagrams from it in frames.
  - 4317, the API, is never forwarded (`"onAutoForward": "ignore"`). It stays behind the UI's proxy and accepts only loopback `Host` headers.
- **Origins:** the engine reads `CODESPACES`, `CODESPACE_NAME` and `GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN`, and accepts exactly the two forwarded origins it derives from them. It still binds every server to 127.0.0.1. Keep the ports **private**, the default.
- **A blank frame:** if a lesson app, diagram or image stays blank, open the **Workshop sandbox** port (4318) once from the **Ports** panel, then reload the workshop. The tab it opens may show "Same-site request denied" (403). That is expected, because the sandbox refuses navigation from the workshop's own site, and the visit still signs you in to the port. In our testing, a private port asks you to sign in on its first visit, and that can't happen inside a frame. Never make it public, because anyone with its URL could then read your code from it.

The codespace runs under your own GitHub account and uses its free monthly allowance. At the time of writing, a personal account includes 120 core hours and 15 GB-month of storage on GitHub Free, and 180 core hours and 20 GB-month on GitHub Pro. These figures can change ([How use of GitHub Codespaces is measured](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces)).

Stop the codespace when you pause, because only a running codespace uses compute. Delete it when you finish, after pushing your work. By default, a stopped codespace is deleted after 30 days, and `.workshop/` goes with it ([Understanding the codespace lifecycle](https://docs.github.com/en/codespaces/about-codespaces/understanding-the-codespace-lifecycle)).

The live Azure modules (3–6, 8 and 10) need `az login --use-device-code` inside the codespace, and the same cost notice applies. Their resources are billed to your Azure subscription until **Shut down Azure** and **Verify cost is zero**.

## Tracks

Concepts, theory and check questions are shared; hands-on code is per track. `course.json#tracks` declares two:

- **TypeScript** (`typescript`, Node.js 22 and Vitest): every step, in `exercises/NN/problem/` and `solution/`.
- **.NET (C#)** (`dotnet`, .NET 10 (LTS) or later and xUnit): the steps listed in its `steps`, with C# hands-on in `exercises/NN/tracks/dotnet/` (`lab.json`, `problem/`, `solution/`). Each project is a `.csproj` with its tests beside the code, and `packages.lock.json` pins every NuGet package, restored in locked mode in CI. The lessons are shared: each Hands-on section has a table that names the entry file and every function on each track, and a short note where the C# code differs. Most function names are the TypeScript names in PascalCase (`parseVersion` is `Readiness.ParseVersion`); two differ: `readiness` is `Readiness.Evaluate`, and `bm25` is `Ranking.Bm25`, because C# does not allow a member named like its class. Constants and some types differ in more than case (`STANDARD` is `Analyzer.Standard`, `MINIMUM_NODE` is `Readiness.MinimumNode`, and `Version` is `ToolVersion`), so the tables in each lesson are the reference for file and function names; for constants and types, read the lesson's C# note and the C# starter. Steps not yet ported show as "Not in this track". Modules 0 to 2 are ported; **FastAPI** is planned.

`npm run setup`, `npm run doctor` and the other course commands run in a track: `ICODE_TRACK` when it is set, otherwise the track you chose, otherwise the course default, TypeScript, with one line saying so. Choose a track with `npm run track dotnet` (or `npm run track typescript`), or with the track chooser the app shows on first open. `npm run validate` checks every track. `npm test` runs the TypeScript track, and `ICODE_TRACK=dotnet npm test` runs the .NET track through the engine's dotnet adapter (`dotnet test`): every C# starter must fail on `Not implemented`, every solution must pass, and only the entry file may differ between them.

## Module map

The workshop numbers steps within each module (step 3.1, step 3.2, …); the folder IDs behind them are reserved in blocks per module, so they have gaps (see [`docs/course-step-map.md`](../docs/course-step-map.md)). Check questions are interactive in the workshop.

| Steps | Module | Status | You build |
|---|---|---|---|
| 0.1–0.3 | **0 · Welcome** | authored | Course readiness check; cost estimate, cost-banner and verify-to-clear rules; a module recap with production notes |
| 1.1–1.4 | **1 · Search foundations** | authored | Governed naive retrieval under a token budget; tokenizer, analyzer and inverted index; BM25 checked against a hand-worked example; a module recap with production notes |
| 2.1–2.4 | **2 · Index design** | authored | Index-definition validator (attributes, types, vectors, names); the Northbank schema, document keys and governance review; query-parser choice and OData governance filters with schema checking; a module recap with production notes |
| 3.1–3.8 | **3 · Provision and load (live)** | authored | Bicep review and service limits; index deployment with an update-or-rebuild plan; push batching with 207 handling and retries; keyless Blob data source and `jsonArray` indexer; language and key phrase skillset with the enrichment tree; knowledge store projections (offline); governed queries with hit-level checks; shutdown and verify; a module recap with production notes |
| 4.1–4.5 | **4 · Chunking and embeddings** | authored | Fixed, sentence and structure chunkers compared; cosine, dot product and normalisation; vector fields, HNSW and recall against exact KNN with real embeddings; integrated vectorization with index projections and a vectorizer (live); a module recap with production notes |
| 5.1–5.5 | **5 · Retrieval modes** | authored | Governed vector queries and pre- versus post-filtering across shards; Reciprocal Rank Fusion with k = 60 and vector weights; semantic configuration, reranking of the top 50, captions and answers (live); a BM25, vector, hybrid and hybrid-plus-semantic bake-off with MRR@5 (offline fixtures and live); a module recap with production notes |
| 6.1–6.5 | **6 · Secure retrieval** | authored | A server-side query builder that no caller can widen, with a send gate and hit checks; per-user trimming with `search.in` and native document-level permissions; an access-plan validator for keyless, least-privilege roles (live key refusal); a retrieved-text sanitiser and prompt assembler with tool authority kept on the server; a module recap with production notes |
| 7.1–7.5 | **7 · Evaluation** | authored | Precision@k, Recall@k, MRR and NDCG against a hand-worked example; a validated, leakage-free labelled set split by intent group, with judge agreement; a citation-fidelity checker and an LLM-as-judge harness with bias probes and bootstrap intervals; a CI quality gate on paired runs; a module recap with production notes |
| 8.1–8.5 | **8 · Grounded answers (RAG API)** | authored | Evidence selection and an evidence prompt with citations; retrieval-versus-generation diagnosis; abstention before and after the model with its metrics; a strict zod schema, structured outputs and evidence checks; the TypeScript answer API with fakes offline and Azure live; a module recap with production notes |
| 9.1–9.4 | **9 · React FAQ app** | authored | NDJSON streaming of the checked answer with a UI state machine; safe rendering of answers and allow-listed source links; the React FAQ screen with loading, streaming, I don't know and error states, live regions and focus, plus an offline preview; a module recap with production notes |
| 10.1–10.6 | **10 · Agent** | authored | A RAG-or-agent decision helper with the controls each action needs; an MCP server whose `search_faq` is governed and trimmed from the session, with an authorized, audited `flag_answer_for_review`; Foundry IQ knowledge source, knowledge base, retrieve and MCP tool builders with per-user authorization (offline and live); per-user conversation memory with a budgeted window, summaries and follow-up rewriting; a router with two specialists that don't share tools and one shared approval gate; a module recap with production notes |
| 11.1–11.4 | **11 · Operate and finish** | authored | A capacity planner that recommends tier, replicas and partitions with a monthly cost; diagnostic-log analysis with throttling rate, p95 latency, alerts, indexer health and an alias swap; shutdown and verify, a capstone review and a course-completion checker; a module recap with production notes |
| A1.1–A1.9 | **Advanced A1 · Agents and MCP** | authored | Tool schemas, the agent loop, retries and idempotency, planning, human approval, MCP server and client, agent evaluation; a module recap with production notes |
| A2.1–A2.9 | **Advanced A2 · Production AI** | authored | Tenant isolation and ACLs, PII, injection defences, resilience, rate limits, safe caching, observability, release safety; a module recap with production notes |
| A3.1–A3.9 | **Advanced A3 · Design drills** | authored | Capacity, latency budgets, cost models, retrieval strategy, SLOs, FMEA, model selection, design review; a module recap with production notes |

Every advanced module uses the step template (concept, theory, check questions, hands-on, recap). A3's lessons also keep a model answer outline after the check questions.

## Modules 0–2 — welcome, search foundations and index design (local, free)

**Objective:** understand what the course builds and what it costs before anything exists; build lexical search from the inside (analyzer, inverted index, BM25); design and validate the governed Northbank index and the filters that enforce governance.

- **Setup:** `npm run setup`. **Run and test:** open steps 0.1–2.3, or `npm test`. Expected: every starter fails on `Not implemented: <function>`; every solution passes (7–9 tests per step).
- **Cost:** £0. No cloud resources, API keys or network calls; data is synthetic (`corpus.ts`). Nothing to clean up. Step 0.2 (Costs, setup and shutdown) explains the paid steps' costs and shutdown before they are reached.
- **Limitations:** the tokenizer is a simplified standard tokenizer; BM25 scores will not equal Azure's `@search.score` (Azure computes per-shard statistics); the index validator and OData checker model a documented subset (common EDM types; no complex types, geography, `any`/`all` or functions). The service remains the authority.

## Modules 3–5 — provision and load, chunking and embeddings, retrieval modes (live Azure, paid while running; Modules 6, 8 and 10 reuse the same resources)

**Objective:** run the Northbank index on a real, keyless Azure AI Search service: provision it with Bicep, load it by push and by pull (Blob, `jsonArray`, skillset), query it with governance on every request, chunk and embed content yourself and with integrated vectorization, then compare vector, hybrid and semantic retrieval on labelled questions.

- **Extra prerequisites:** an Azure subscription; permission to create resource groups and role assignments in it (Owner, or Contributor plus User Access Administrator, at subscription scope); the [Azure CLI](https://aka.ms/azure-cli), signed in with `az login`. Step 3.1 and the [Set up Azure](azure-setup.md) runbook cover all of it, including region and model configuration.
- **Run and test:** open steps 3.1–5.4, or `npm test`. Every step has **offline tests** (exact REST requests against a fake transport, always run) and, for 3.1–3.5, 3.7, 4.3, 4.4, 5.3 and 5.4, **live tests** that run only when `.azure/env.json` exists. Steps 3.6, 4.1, 4.2, 5.1 and 5.2 are offline only. The semantic-ranker tests (32 and 33) use the service's free semantic plan, whose monthly allowance fails rather than bills when it runs out. Course acceptance and CI never call Azure (`ICODE_AZURE_LIVE=0`).
- **Limitations:** the indexer, enrichment-tree and knowledge-store functions in steps 3.4–3.6, the filter-mode model in step 5.1 (Vector queries: k, filters and weights), the reranking model in step 5.3 (Semantic ranker: reranking, captions and answers) and the bake-off fixtures in step 5.4 (The retrieval bake-off) are offline models for reasoning, not emulations of the service; the live runs on a real subscription are the evidence for service behaviour.

Run every Azure action from the workshop's **Actions** tab (group **Module 3 · Azure**). Set-up and shutdown ask you to type a confirmation in an Icode dialog. Each action is also an npm script you can run from a terminal in `course/`, where the same confirmation is a prompt. Confirmations guard against accidental and automated answers (piped or early input), not against a program on your machine that deliberately imitates Icode; see step 3.1 (Provision Azure AI Search with Bicep).

```sh
npm run azure:prices   # live list prices for the configured region; no sign-in, creates nothing
npm run azure:plan     # checks your login, model availability and live list prices; creates nothing
npm run azure:up       # shows what will be created, then requires you to type "create"
npm run azure:status   # what is running and an estimate of the search cost so far
npm run azure:down     # deletes the course resource group after you type its name
npm run azure:verify   # confirms nothing from the course remains; only this clears the cost banner
```

A red cost banner shows on every lesson while course resources exist or may exist, and **"Cost status unknown"** when a check could not read the subscription. It is driven by marker files in `course/.azure/`. A copy of the record outside the course folder, watched by the `azure-cost-watch` sidecar, brings the banner back if `course/.azure/` is deleted. Only `azure:verify`, sweeping the recorded subscription by the course tag, clears it (steps 3.1 and 3.7).

| What `azure:up` creates | How it is charged |
|---|---|
| Azure AI Search, Basic tier, 1 search unit, system-assigned identity | Every hour it exists, whether or not you use it. `azure:plan` shows the current list price for your region. |
| Semantic ranker, free plan; key phrase and language skills | Free allowances (the skills: 20 documents per indexer per day); beyond them, requests fail rather than being billed. |
| Azure OpenAI (S0) with an embedding deployment (`text-embedding-3-small`) and a chat deployment (`gpt-5-mini`) | Per token only; the modules use a small number of tokens. |
| Storage account (StorageV2, Standard LRS) with the `northbank-faq` container | Per GB stored and per operation; the course stores a few kilobytes. |
| Role assignments for you and for the search service's identity | Free. Keys are disabled on all three resources; every call uses a Microsoft Entra ID token. |

Everything goes into one resource group, tagged `course=senior-ai-engineer-labs`, `owner` and `expiresAt`. `azure:down` refuses to delete a group without that tag, deletes the whole group, purges the soft-deleted Azure OpenAI account and removes `.azure/env.json`; `azure:verify` then checks the subscription for anything left with the course tag, including the storage account. Deleting the resource group is what stops the charges: stopping the workshop or your computer does not. Budget alerts in Azure notify you; they do not stop spending.

Region and models are set in `azure/config.json` (default `swedencentral`). `azure:plan` refuses models that your region does not offer or that retire within a week; change the config if it does. List prices come from the public Azure Retail Prices API and may differ from your agreement.

## Module 6 — secure retrieval (steps 6.1–6.5)

**Objective:** make "only approved, in-date content, only for users allowed to see it" a property the server enforces and a reviewer can verify; call the service keyless with least-privilege roles; and treat retrieved text as data, never as instructions.

- **Prerequisites:** Modules 2 and 3 (the Northbank schema and governance filter; the keyless service). The live tests need `.azure/env.json` from **Set up Azure**, and the Northbank index from step 3.2 (Create the Northbank index on Azure).
- **Run and test:** open steps 6.1–6.4, or `npm test`. Expected: every starter fails on `Not implemented: <function>`; every solution passes (13–21 tests per step). Steps 6.1 and 6.3 have **live tests** (a governed query on the loaded index; `servicestats` with a token, a fake key and no credentials) that run only when `.azure/env.json` exists. Steps 6.2 and 6.4 are offline only.
- **Cost:** offline, £0. The live tests send a few queries to the search service that Module 3 creates and create nothing; the service bills by the hour while it exists, so shut down and verify afterwards (step 3.7, Query the live index, then shut down). Private endpoints are taught in theory only and are never deployed.
- **Limitations:** the send gate checks the shape this builder produces, not arbitrary OData; the trimming and native-permission functions model documented rules offline, and the course does not deploy a permission-enabled index; the injection heuristics are a backstop that paraphrases evade, which step 6.4's tests show.

## Module 7 — evaluation (local, free; steps 7.1–7.5)

**Objective:** measure retrieval and answers with numbers you can defend: the standard retrieval metrics, a labelled set that is valid, governed and free of leakage, groundedness kept separate from relevance, and a CI gate that blocks real regressions and not noise.

- **Prerequisites:** Modules 5 and 6 (the retrieval modes and the governance rules the labels follow). **Setup:** none beyond `npm run setup`.
- **Run and test:** open steps 7.1–7.4, or `npm test`. Expected: every starter fails on `Not implemented: <function>`; every solution passes (11–22 tests per step).
- **Cost:** £0. No cloud resources, API keys or network calls: judges are deterministic fake models and the bootstrap is seeded. Nothing to clean up.
- **Limitations:** the citation-fidelity checker uses word and number overlap, so it misses paraphrased support and cannot see a flipped negation; the fake judges model biases and do not measure a real judge model; the labelled set is synthetic and small, which the confidence intervals make visible.

## Module 8 — grounded answers, the RAG API (steps 8.1–8.5)

**Objective:** answer Northbank questions only from governed evidence, with citations, and say "I don't know" when the evidence is missing or the model's reply fails a check.

- **Prerequisites:** Modules 5–7. The live test needs `.azure/env.json`, the Northbank index (step 3.2, Create the Northbank index on Azure) and its semantic configuration (step 5.3, Semantic ranker: reranking, captions and answers).
- **Run and test:** open steps 8.1–8.4, or `npm test`. Expected: every starter fails on `Not implemented: <function>` (step 8.3's schema starts as a TODO); every solution passes (8–23 tests per step). Step 8.4 (The grounded answer API) has a **live test** that runs only when `.azure/env.json` exists.
- **Cost:** offline, £0, with a fake model and a fake search. The live test sends a few semantic queries (free semantic plan) and up to two `gpt-5-mini` chat completions (per token); the search service bills by the hour while it exists, so shut down and verify afterwards (step 3.7, Query the live index, then shut down).
- **Limitations:** the number and citation checks are deterministic and partial (they do not judge meaning); the live adapter does not apply per-user trimming, streaming, retries or rate limits, which steps 6.2 and A2.4–A2.7 cover as patterns.

## Module 9 — the React FAQ app (local, free; steps 9.1–9.4)

**Objective:** put the grounded answer API in front of customers: stream progress and the checked answer, render answers and sources safely, and handle every state, including "I don't know", accessibly.

- **Prerequisites and setup:** Module 8. `npm run setup` installs the React and test dependencies, pinned exactly in `package.json`: `react` and `react-dom` 19.3.1 (with their types), `@testing-library/react` 16.3.3, `@testing-library/dom` 10.4.2 and `jsdom` 28.1.0 for component tests.
- **Run and test:** open steps 9.1–9.3, or `npm test`. Expected: every starter fails on `Not implemented: <function>`; every solution passes (6–11 tests per step). Step 9.3's **Preview** shows the FAQ screen on an offline fake answer service.
- **Cost:** £0. No cloud resources or network calls: the answer service is a fake `fetch` that streams canned, checked answers. Nothing to clean up.
- **Limitations:** the component tests check structure (labels, roles, live regions, focus), not a real screen-reader experience; the preview uses the fake service, and wiring the screen to a running step 8.4 (The grounded answer API) API is left to your own app.

## Module 10 — agent (steps 10.1–10.6)

**Objective:** decide when an agent is the right design, build Northbank search as an MCP tool that is governed and trimmed on the server with one authorized and audited action, use a Foundry IQ knowledge base with per-user authorization, and split the agent into a router and specialists that share one approval gate.

- **Prerequisites:** Module 6 (the governed and trimmed query builder, and retrieved text as data). The live test of step 10.3 (Foundry IQ knowledge bases and agentic retrieval) needs `.azure/env.json` from **Set up Azure** and the live tests of steps 3.2, 5.3 and 6.1 (index, semantic configuration and documents).
- **Run and test:** open steps 10.1–10.5, or `npm test`. Expected: every starter fails on `Not implemented: <function>`; every solution passes (9–22 tests per step). Step 10.2 (Azure AI Search as an MCP tool) runs a real MCP client and server from `@modelcontextprotocol/sdk` over the in-memory transport. Step 10.3 (Foundry IQ knowledge bases and agentic retrieval) has one **live test** that runs only when `.azure/env.json` exists, and an optional Foundry agent live test that also needs `FOUNDRY_PROJECT_ENDPOINT`, `FOUNDRY_KB_CONNECTION` and `FOUNDRY_MODEL` for a Foundry project you create yourself; it creates and deletes the agent without invoking it.
- **Cost:** offline, £0. Step 10.3's live test creates a knowledge source and a model-free knowledge base on the course service, makes one retrieve call (semantic ranker on the free plan) and deletes both; the service bills by the hour until shutdown and verify (step 11.3, Shut down, verify and capstone).
- **Limitations:** the MCP server's search backend is a fake in the tests; approvals are an in-memory list standing in for the application's own approval UI; the knowledge base MCP endpoint uses the stable `2026-04-01` API, which returns extractive grounding only; per-user permission filtering is modelled, and the course index has no permission fields.

## Module 11 — operate and finish (steps 11.1–11.4)

**Objective:** size a service from a measured workload and cost it; operate it with metrics, logs, alerts, indexer health and zero-downtime rebuilds; then shut down, verify cost is zero, review the whole course and check that every artefact is present and passing.

- **Prerequisites:** Modules 3 and 6 (the live service, its shutdown and verify, and the governance artefacts). The completion checker also lists the Module 7 evaluation artefacts.
- **Run and test:** open steps 11.1–11.3, or `npm test`. Expected: every starter fails on `Not implemented: <function>`; every solution passes (13–17 tests per step). All three steps are offline.
- **Cost:** offline, £0. Step 11.1's prices are illustrative fixtures, not quotes (`npm run azure:prices` shows live list prices). Step 11.3 (Shut down, verify and capstone) runs **Shut down Azure** and **Verify cost is zero** through the course actions; the banner clears only when Verify finds nothing. Diagnostic settings and Log Analytics are taught in theory only and never created.
- **Limitations:** tier limits are copied from Microsoft Learn with the date checked and vary by service creation date and region; the planner needs a measured per-replica QPS; the log analysis runs on synthetic records; the completion checker runs on a snapshot passed to it and does not read the workspace.

## Advanced A1 — agents and MCP (local, free; steps A1.1–A1.9)

**Objective:** build a tool-using expenses assistant the way you would ship one — validated tool calls, a bounded loop, safe retries, explicit control flow, human approval for high-impact actions, MCP on both sides, and an evaluation suite that includes prompt injection through tool outputs.

- **Prerequisites and setup:** `npm run setup`. A1 adds two development dependencies, both pinned exactly in `package.json`: the official MCP TypeScript SDK, `@modelcontextprotocol/sdk` 1.32.2, and `zod` 4.6.7, which steps A1.6 and A1.7 import directly for tool schemas (the SDK also depends on it; declaring it avoids relying on a transitive install). The SDK is not small: it adds 93 packages to `package-lock.json` (Express, Hono, Ajv, jose and others for its HTTP transports and auth), although the lab uses only its in-memory transport.
- **Run and test:** open steps A1.1–A1.8 in the workshop, or `npm test` for the whole course. Expected: every starter fails on `Not implemented`, every solution passes (8–11 tests per step).
- **Cost:** £0. Models are scripted fakes; MCP servers and clients talk over the SDK's `InMemoryTransport` (no process, port or network). No cloud resources are created, so there is nothing to clean up or verify afterwards.
- **Limitations:** no real model is called, so the lab proves the control code around a model, not a model's behaviour; the injection heuristics in step A1.8 (Agent evaluation and prompt injection) are a teaching aid that paraphrased attacks will evade; step A1.7's client covers the handshake, capabilities, pagination and tool calls, not notifications, cancellation, sampling or HTTP transports.

## Advanced A2 — production AI (local; steps A2.1–A2.9)

**Objective:** harden a RAG service for production in a regulated firm: enforce access in retrieval, keep PII out of prompts and logs, resist prompt injection and measure it, survive provider failures, share capacity fairly, cache safely, observe every request, and release changes behind metrics-driven rollback.

**Prerequisites:** the foundation modules; it references grounded prompts, orchestration and evaluation gates, which Modules 7–8 cover (planned). **Setup:** none beyond `npm run setup`. **Cost:** £0 — no cloud resources, API keys or network calls; models, embeddings, clocks, IDs and randomness are injected fakes, so results are deterministic. Nothing is provisioned, so there is nothing to clean up.

**Run and check:** open steps A2.1–A2.8 with `npm start`, or run `npm test`; each solution prints its Vitest summary (79 tests across the 8 steps) and each starter fails on `Not implemented`.

**Limitations:** the components are in-memory, single-process teaching implementations. Regex PII detection misses names and addresses, and placeholders can collide with user text that already looks like one; the injection scanner is a bypassable heuristic (the red-team suite shows a case it misses); rate limits and caches would need a shared store across instances; the tracer is a stand-in for OpenTelemetry. No results from real models or traffic are claimed.

## Verification

```sh
npm run typecheck     # strict TypeScript over every starter and solution
npm run validate      # engine course validation
npm test              # through the engine: every starter fails, every solution passes, learner journey
npm run test:browser  # real UI in Chromium (needs: npx playwright install chromium)
npm run test:tools    # engine pin check and Azure setup/shutdown decision logic, offline
```

`npm test` writes `acceptance-results/icode.json`. CI (`course` job in `.github/workflows/ci.yml`) runs all of the above.

## Authoring a new step

Add `exercises/NN/` using an ID from your module's block in [`docs/course-step-map.md`](../docs/course-step-map.md), with `lab.json`, `README.md` and complete `problem/` and `solution/` projects, each with a `package.json` whose `test` script is `vitest`. Starters must fail with `Not implemented: <function>` errors, not setup errors; only the entry file may differ between `problem/` and `solution/`. Register the step in `course.json` under its `module-NN-…` module; step IDs are two digits and unique across the whole course (at most 100). See the engine's `docs/course-authoring.md`.

A foundation lesson has the sections `## Concept`, `## Theory`, `## Check questions`, `## Hands-on` and `## Recap and next`, in that order, then `## Further reading` with Microsoft Learn links for every Azure claim. Check questions are 3–5 fenced blocks:

````markdown
```question
prompt: Is semantic ranking the same as vector search?
options:
  - Yes
  - No, it reranks a candidate set from keyword or hybrid retrieval
answer: No, it reranks a candidate set from keyword or hybrid retrieval
explanation: >-
  Always explain why. Answers must match an option word for word when options are given.
source: handoff   # only for questions reconstructed from the study handoff
```
````

The review factory checks both rules on every pull request.

**Learn alongside.** A step can list 1–3 Microsoft Learn resources in its `lab.json` under `"learn"`: `title`, `url` (learn.microsoft.com, or a Microsoft GitHub organisation for samples), `type` (learning path, module, exercise, quickstart, tutorial, how-to, guide, sample, doc or credential), `minutes`, `relation` (`ahead`, `alongside` or `deeper`) and a one-sentence `why`. `npm run learn:write` renders the list as a callout before the check questions, and `npm run test:tools` checks that every list is valid and every lesson matches its list. Recaps don't have a box; they list Learn training, credentials and guides in their Further reading. The course home page ([`exercises/README.md`](exercises/README.md)) holds "Your Microsoft Learn path", with the credentials and the AI-103 coverage table: each in-scope objective, rated covered or partial, with links to the steps that teach it.

A module ends with a **recap** step, "Recap: what we learned": for each step, the problem, the course's approach and whether that is the production answer (or what replaces it, and when). It holds the module's Further reading, has no hands-on, and is marked `"isRecap": true` in its `lab.json`, so course acceptance and the review factory check its shape instead of running tests. Modules 0 to 11, and Advanced A1, A2 and A3, have one.

Tests are practice feedback that learners can read and edit; they are not tamper-resistant grading.
