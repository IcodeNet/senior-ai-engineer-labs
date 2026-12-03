# Senior AI Engineer Labs

A course for **senior AI engineers** on **Azure AI Search for apps and agents**, taught entirely through an interactive [Icode Workshop](https://github.com/IcodeNet/Icode-workshop) course. One project runs through it, **Northbank Support**, a governed FAQ knowledge base: you design the index, load it, make retrieval good and safe, measure it, then put it behind an API, a React FAQ app and an agent. Every foundation step teaches the concept and theory, checks understanding with explained questions, then proves it hands-on: a failing starter, tests and a reference solution.

Watch the 2-minute course overview and read the article on LinkedIn: [Azure AI Search for Apps and Agents](https://lnkd.in/p/eSq5Q6DH).

The repository contains two things:

| Folder | What it is |
|---|---|
| [`course/`](course/README.md) | The Icode Workshop course — lessons, exercises, tests and solutions |
| [`agent-factory/`](agent-factory/README.md) | The review factory — automated, report-only review of every change |

## The course

Runs on your own machine (laptop or desktop), or in a GitHub codespace (see below). Modules 0–2, 7, 9 and 11 and the advanced modules cost nothing: no cloud account or API key. Modules 3–6, 8 and 10 add live Azure tests, paid while their resources exist.

**Prerequisites:** Node.js 22.13 or later, Git, and for the .NET track only the [.NET 10 SDK](https://dotnet.microsoft.com/download) or later (on an Apple Silicon Mac, use the Arm64 installer).

```sh
cd course
npm run setup   # installs the pinned Icode engine and the course dependencies
npm start       # opens the workshop at http://127.0.0.1:5173
```

To update, run `git pull && npm start` in `course/`. `npm start` checks the engine checkout against the pin in `course/icode/engine.json` and moves it there first when they differ.

Pick a lesson, edit **Your code**, then **Run tests**. Your work and progress are saved locally; **Reset your code to the starter** restores the starter.

### Run it in the cloud (GitHub Codespaces)

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/IcodeNet/senior-ai-engineer-labs)

The repository has a dev container, so the course can also run in a GitHub codespace instead of on your machine. It comes with Node.js 22, Git, the .NET 10 SDK and the Azure CLI. When the codespace is created, it runs `cd course && npm run setup`. Then the workshop starts by itself in a terminal of its own, and opens in a browser tab (port 5173, labelled **Workshop**). If it doesn't start, run `cd course && npm start` in the terminal. Closing that terminal stops the workshop; `cd course && npm start` starts it again. If the tab doesn't open, open port 5173 from the **Ports** panel, or type its forwarded address into the browser's address bar. The engine works out the codespace's forwarded addresses for itself, so there is nothing to configure. Keep the forwarded ports private, the default. If a lesson app, diagram or image stays blank, open the **Workshop sandbox** port (4318) once from the **Ports** panel, then reload the workshop. The tab it opens may show "Same-site request denied" (403). That is expected, because the sandbox refuses navigation from the workshop's own site, and the visit still signs you in to the port. In our testing, a private port asks you to sign in on its first visit, and that can't happen inside a frame. Never make it public, because anyone with its URL could then read your code from it.

- **It runs under your own GitHub account.** Its usage counts against your account's free monthly allowance. At the time of writing, a personal account includes **120 core hours and 15 GB-month of storage on GitHub Free**, and **180 core hours and 20 GB-month on GitHub Pro**. A 2-core machine uses 2 core hours per hour. Without a payment method, usage is blocked when the allowance runs out. These figures can change, so check [How use of GitHub Codespaces is measured](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces) and [Product usage included](https://docs.github.com/en/billing/reference/product-usage-included).
- **Stop the codespace when you take a break, and delete it when you're done.** A running codespace uses compute. A stopped one uses only storage. By default, a codespace times out after 30 minutes of inactivity, and a stopped codespace is deleted after 30 days. Push your work first, because deleting removes it ([Understanding the codespace lifecycle](https://docs.github.com/en/codespaces/about-codespaces/understanding-the-codespace-lifecycle)). Your progress in `course/.workshop/` lives in the codespace, not in git.
- **The live Azure modules still need you to sign in to Azure inside the codespace.** Run `az login --use-device-code` in the codespace's terminal ([Sign into Azure interactively](https://learn.microsoft.com/en-us/cli/azure/authenticate-azure-cli-interactively)). The same cost notice applies: the Azure resources are billed to your Azure subscription while they exist, wherever the course runs. Shut them down and verify with `npm run azure:down` and `npm run azure:verify`.

| Module | Steps | Status |
|---|---|---|
| 0 · Welcome: what you'll build, how this course works, costs and shutdown before anything is created, module recap | 0.1–0.3 | authored |
| 1 · Search foundations: why retrieval, analyzers and the inverted index, BM25, module recap | 1.1–1.4 | authored |
| 2 · Index design: field attributes, the Northbank schema, query syntax and OData filters, module recap | 2.1–2.4 | authored |
| 3 · Provision and load (live): Bicep and costs, the Northbank index, push loading, Blob indexer with `jsonArray`, skillset, knowledge store, governed queries, module recap | 3.1–3.8 | authored |
| 4 · Chunking and embeddings: chunkers compared, similarity metrics, vector fields and HNSW, integrated vectorization (live), module recap | 4.1–4.5 | authored |
| 5 · Retrieval modes: vector queries and filter modes, hybrid search with RRF, semantic ranker (live), the retrieval bake-off (live), module recap | 5.1–5.5 | authored |
| 6 · Secure retrieval: server-enforced approval filters, per-user security trimming, keyless least-privilege access, prompt injection in retrieved text, module recap | 6.1–6.5 | authored |
| 7 · Evaluation: retrieval metrics, a leakage-free labelled set, groundedness and relevance with an LLM-judge harness, a CI quality gate, module recap | 7.1–7.5 | authored |
| 8 · Grounded answers (RAG API): evidence prompts with citations, abstention, zod and evidence checks, the TypeScript answer API (live), module recap | 8.1–8.5 | authored |
| 9 · React FAQ app: streaming checked answers, safe citations, accessible states, component tests and a preview, module recap | 9.1–9.4 | authored |
| 10 · Agent: RAG or agent, Azure AI Search as an MCP tool with an authorized action, Foundry IQ knowledge bases and agentic retrieval, conversation memory and threads, a multi-agent router with a shared approval gate, module recap | 10.1–10.6 | authored |
| 11 · Operate and finish: capacity and cost, monitoring and operations, shutdown and verify, capstone review, module recap | 11.1–11.4 | authored |
| Advanced A1 · Agents and MCP, module recap | A1.1–A1.9 | authored |
| Advanced A2 · Production AI, module recap | A2.1–A2.9 | authored |
| Advanced A3 · Design drills, module recap | A3.1–A3.9 | authored |

**Tracks:** the lessons are shared and the hands-on is per track. TypeScript covers every step; .NET (C#) covers Modules 0–2 so far, and its other steps show "Not in this track"; FastAPI is planned. The full module map is in [`course/README.md`](course/README.md#module-map) and the step-number plan in [`docs/course-step-map.md`](docs/course-step-map.md).

The local modules use deterministic fakes, so they are repeatable and free. Modules 3–6, 8 and 10 also run against **real Azure** and cost money while their resources exist:

```sh
npm run azure:plan   # live prices and model checks; creates nothing
npm run azure:up     # type "create" to provision one tagged resource group
npm run azure:down   # type the group name to delete everything; charges stop
npm run azure:verify # confirms nothing remains
```

The Basic search service is billed every hour until `azure:down`; Azure OpenAI is billed per token; the storage account per GB and operation. See [`course/README.md`](course/README.md#modules-35--provision-and-load-chunking-and-embeddings-retrieval-modes-live-azure-paid-while-running).

Details, verification commands and the authoring guide: [`course/README.md`](course/README.md).

## Reporting a problem

In the workshop, the flag in each step header (**Report a problem with this step**, also in the keyboard shortcuts dialog and the command palette) opens a new issue in this repository with the step, track and versions filled in; nothing is sent until you submit it on GitHub. You can also open one directly from [Issues](https://github.com/IcodeNet/senior-ai-engineer-labs/issues/new/choose): **Course bug**, **Content or accuracy**, or **Setup or Azure cost**. Never include keys, tokens or connection strings.

## The review factory

A deterministic reviewer that runs on every pull request and every push to `main`. It checks changed paths (agent-rule changes, engine pin changes, teaching code outside the course) and the whole course structure (every step registered, nothing stray in a step folder, identical tests in starter and solution, starters that fail on stubs, solutions without stubs, the Vitest runner, the step template with 3–5 valid check questions on foundation lessons, an interview question on the others). It publishes a findings table in the job summary and an `agent-review.json` artifact.

It is **report-only** and **not** an independent or AI reviewer: findings never fail a build until their precision has been measured. Rules and roadmap: [`agent-factory/README.md`](agent-factory/README.md).

```sh
pnpm install
pnpm --filter @labs/agent-factory test
```

## Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request:

- **verify** — installs the workspace and typechecks, tests and builds the review factory;
- **course** — sets up the pinned engine, typechecks every exercise, unit-tests the Azure setup/shutdown logic, compiles the Azure Bicep template (nothing is deployed), validates the course, runs every starter (must fail) and solution (must pass) through the engine, checks the learner journey, and drives the real workshop UI in Chromium.

`.github/workflows/agent-review.yml` runs the review factory.

## Status

The course structure is in [ADR 0005](docs/architecture/0005-azure-ai-search-course-redesign.md). Modules 0–11 and A1–A3 are authored in TypeScript; the .NET track covers Modules 0–2, and the FastAPI track is planned. The live Azure steps (Modules 3–6, 8 and 10) are verified offline in CI; their live run has not yet been verified on a real subscription. The advanced modules A1–A3 are local and deterministic, verified in CI. Progress and evidence: [`docs/PROGRESS.md`](docs/PROGRESS.md). Decisions: [`docs/architecture/`](docs/architecture/).

## Rules for contributors and agents

[`AGENTS.md`](AGENTS.md) holds the working rules, including evidence-first reporting and approval gates for cloud spend. Financial-services examples use synthetic data only.
