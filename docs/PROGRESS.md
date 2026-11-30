# Project status

Last updated: 2026-11-28. This file records current status only; history is in commit messages and pull requests.

## Mission
Build an objective-driven, production-minded AI engineering learning platform and portfolio, taught through the Icode Workshop course in `course/`. Each step connects theory, interview drills, runnable implementations, tests, evaluation and operational considerations.

## Confirmed decisions
- Teach only through the Icode Workshop course in `course/`: native format, engine pinned by commit in `course/icode/engine.json`, TypeScript + Vitest exercises ([ADR 0002](architecture/0002-icode-workshop-course.md)).
- The repository holds only the course and the review factory (`agent-factory/`) ([ADR 0003](architecture/0003-course-and-factory-only.md)).
- Course structure: foundation Modules 0–11, advanced modules A1–A3, fixed step-ID blocks and a step template ([ADR 0005](architecture/0005-azure-ai-search-course-redesign.md), [step map](course-step-map.md)).
- Local, zero-cost exercises with deterministic fakes; any cloud integration requires a cost estimate and explicit approval first, with scoped cleanup and post-cleanup verification ([ADR 0004](architecture/0004-real-azure-lab.md)).
- Use environment variables or identity credentials; never commit secrets. Use synthetic or publicly approved financial-services examples.
- Public content is written in the present tense (see `AGENTS.md`).

## Course status

| Steps | Content | Status | Evidence |
|---|---|---|---|
| 01–02 | Module 0 · Welcome: readiness check; costs, cost banner and verify-to-clear rules | authored, CI verified | CI on `main` at `252516f`: https://github.com/IcodeNet/senior-ai-engineer-labs/actions/runs/46156134479 |
| 05–07 | Module 1 · Search foundations: why retrieval, analyzers and the inverted index, BM25 | authored, CI verified | same run |
| 10–12 | Module 2 · Index design: field attributes, the Northbank schema, query syntax and OData filters | authored, CI verified | same run |
| 17–23 | Module 3 · Provision and load (live): Bicep and costs, index deployment plan, push API, keyless Blob `jsonArray` indexer, skillset, knowledge store (offline), governed queries, shutdown and verify | authored, CI verified offline; **live run on a real subscription not verified** | same run |
| 25–28 | Module 4 · Chunking and embeddings: chunkers compared, similarity metrics, vector fields and HNSW, integrated vectorization (live) | same as Module 3 | same run |
| 30–33 | Module 5 · Retrieval modes: vector queries and filter modes, hybrid search with RRF, semantic ranker (live), the retrieval bake-off with MRR@5 (offline fixtures and live) | authored, on `main`; **live run on a real subscription not verified** | `main` at `c9213f0` |
| 36–39 | Module 6 · Governance and security: server-enforced governance filter, per-user security trimming, keyless least-privilege access (live key refusal), prompt injection in retrieved text | authored, on `main`; **live run on a real subscription not verified** | `main` at `856a86f` (PR #31) |
| 71–78 | Advanced A1 · Agent engineering and MCP, on the step template with links to Modules 6, 7 and 10 | lessons on the step template on `feat/advanced-a1-template`, verified locally; CI and independent review pending | PR on `feat/advanced-a1-template` |
| 79–86 | Advanced A2 · Production AI, on the step template with links to Modules 6, 7 and 11 | lessons on the step template on `feat/advanced-a2-template`, verified locally; CI and independent review pending | PR on `feat/advanced-a2-template` |
| 87–94 | Advanced A3 · Architecture and interview drills, on the step template with model answer outlines and links to Modules 5, 6, 7, 10 and 11 | lessons on the step template on `feat/advanced-a3-template`, verified locally; CI and independent review pending | PR on `feat/advanced-a3-template` |
| 42–45 | Module 7 · Evaluation: Precision@k, Recall@k, MRR, NDCG; a leakage-free labelled set; groundedness, relevance, citation fidelity and an LLM-judge harness with bootstrap intervals; a CI quality gate (all offline) | authored on `feat/module-7-evaluation`, verified offline locally; CI and independent review pending | PR on `feat/module-7-evaluation` |
| 63–65 | Module 11 · Operate and finish: capacity and cost, monitoring and operations, shutdown and verify, capstone review and course-completion checker | authored on `feat/module-11-operate`, verified offline locally; CI and independent review pending; **shutdown and verify on a real subscription not verified** | PR on `feat/module-11-operate` |
| 57–60 | Module 10 · Agent: RAG or agent, Azure AI Search as an MCP tool with an authorized and audited action, Foundry IQ knowledge bases and agentic retrieval, conversation memory and threads (10.4, on `feat/step-10-4-memory`, CI and review pending) (live test gated) | authored, on `main`; **live run on a real subscription not verified** | `main` at `b0ae104` (PR #36) |
| 47–50 | Module 8 · Grounded answers (RAG API): evidence prompt with citations, abstention, zod versus truth, the TypeScript answer API (live) | authored, on `main`; **live run on a real subscription not verified** | `main` at `e5abfcb` (PR #33) |
| 53–55 | Module 9 · React FAQ app: NDJSON streaming of checked answers, safe citations, the accessible FAQ screen with component tests and an offline preview | authored on `feat/module-9-react-faq`, verified offline locally; CI and independent review pending | PR on `feat/module-9-react-faq` |

The CI `course` job sets up the pinned engine, typechecks every exercise, tests the Azure lifecycle logic offline, compiles the Bicep template (nothing deployed), validates the course, runs every starter (must fail) and solution (must pass) and the learner journey through the engine, and drives the workshop UI in Chromium. Agent Factory Review on the same commit: https://github.com/IcodeNet/senior-ai-engineer-labs/actions/runs/46156134415.

Engine pin: see `course/icode/engine.json`. Check questions are authored as fenced `question` blocks, which the pinned engine renders as attempt-first quizzes.

## Link health
`scripts/check-links.mjs` checks every external link in lessons and course pages: Learn pages through Microsoft's public Learn MCP server (`microsoft_docs_fetch`, anchors against headings, moved pages through their redirect), other hosts over HTTP, with retries (429 and 5xx are retried, honouring Retry-After) and an allowlist (`scripts/link-allowlist.json`). Redirect checks on Learn go one at a time, spaced out, and slow down further after a 429. A Learn page whose redirect check still fails after the retries is reported as `unverified`, never `ok`; it does not fail the run. A Learn page that moved silently is reported as `moved` with its actual title, and fails like a dead link: a retired page Learn serves as another page (its title shares no identifying word with the link text, or differs from the title recorded for it in `scripts/link-titles.json`), a training URL that now shows another kind of page, or a redirect into another section (training to docs, another module). The `Link health` workflow blocks a pull request on broken links in the files it changes; a nightly sweep opens a PR for moved or replaced links (never rewriting a current page into the classic Foundry documentation: such a redirect goes into the issue for a manual choice) (and dispatches CI on it, because pushes made with the workflow token start no `pull_request` run), an issue for dead links with no confident replacement (`microsoft_docs_search`), and uploads a report. Nothing merges automatically.

## Review factory
Deterministic, report-only rules run on every pull request and push to `main`: changed-path rules, course structure, the step template and check questions, step layout and present tense. See `agent-factory/README.md`. It is not independent review; `AGENTS.md`'s independent-review requirement is met only by a separate reviewer session.

## Not verified
- A live cycle on a real subscription (`azure:plan` → `azure:up` → the live tests of steps 17–21, 23, 27, 28, 32, 33, 36, 38, 50 and 59 → `azure:down` → `azure:verify`).
- Windows for the fake-`az` engine tests (they run on Linux and macOS), and the Azure actions' TTY confirmation prompt (manual use only).
- A learner's own machine (Windows/macOS) end to end.

## Cloud resources
None provisioned by agents.

## Next actions
1. The .NET track beyond Modules 0–2, and the FastAPI track.
2. Pin an engine commit with interactive check questions once it is on Icode-workshop `main`.
3. Run and record the first live cycle of Modules 3–6, 8 and 10 (owner, approval-gated).
4. Measure the review factory's precision on real changes before letting any rule block a build.

## Open decisions
- Release criteria for the course (which modules, which platforms verified).
- Which Azure subscription, region and budget the live steps use.

## Update protocol
After substantive work, update the tables above to the current state, with evidence (commit, CI run URL). Do not keep a change log here. Never store secrets or personal subscription identifiers.
