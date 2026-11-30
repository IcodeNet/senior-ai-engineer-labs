# Course step-number map

Icode Workshop step IDs are two-digit folder names (`course/exercises/NN`), unique across the whole course, so a course has at most 100 IDs (`00`–`99`). Steps run in the order `course/course.json` lists them, which is ascending ID order with gaps allowed, with one exception: the advanced module recaps (below). The workshop shows module-relative step numbers (A1.9), never folder IDs, so folder order is invisible to learners. Until the engine supports per-track step IDs (planned before the .NET track), every track shares these IDs.

Each foundation module has a **fixed block** of IDs ([ADR 0005](architecture/0005-azure-ai-search-course-redesign.md)), so modules can be authored in parallel pull requests independently, and the advanced modules come after the foundation's whole range.

## Map

| IDs | Module | Status |
|---|---|---|
| 01–04 | Module 0 · Welcome | 01–02 authored, 04 is the module recap |
| 05–09 | Module 1 · Search foundations | 05–07 authored, 09 is the module recap |
| 10–16 | Module 2 · Index design | 10–12 authored, 16 is the module recap |
| 17–24 | Module 3 · Provision and load (live) | 17–24 authored (24 is the module recap) |
| 25–29 | Module 4 · Chunking and embeddings | 25–28 authored, 29 is the module recap |
| 30–35 | Module 5 · Retrieval modes | 30–33 authored, 35 is the module recap |
| 36–41 | Module 6 · Governance and security | 36–39 authored, 41 is the module recap |
| 42–46 | Module 7 · Evaluation | 42–45 authored, 46 is the module recap |
| 47–52 | Module 8 · Grounded answers (RAG API) | 47–50 authored, 52 is the module recap |
| 53–56 | Module 9 · React FAQ app | 53–55 authored, 56 is the module recap |
| 57–62 | Module 10 · Agent | 57–61 authored, 62 is the module recap |
| 63–66 | Module 11 · Operate and finish | 63–65 authored, 66 is the module recap |
| 67–70 | spare (foundation growth) | – |
| 71–78 | Advanced A1 · Agent engineering and MCP | authored (its recap, A1.9, is 95) |
| 79–86 | Advanced A2 · Production AI | authored (its recap, A2.9, is 96) |
| 87–94 | Advanced A3 · Architecture and interview drills | authored (its recap, A3.9, is 97) |
| 95–97 | Advanced module recaps: 95 is A1.9, 96 is A2.9, 97 is A3.9 | authored |
| 98–99 | spare | – |

The foundation reserves 70 IDs for about 33 planned steps; the advanced modules use 24.

**The advanced recap exception.** The advanced blocks 71–78, 79–86 and 87–94 have no spare IDs, so each advanced module's recap lives in 95–97 and `course.json` lists it as the last step of its module. Giving the authored advanced steps new IDs would change every folder reference in them, so the recaps take new IDs instead. The review factory's ascending-order check skips recap steps (`"isRecap": true`), and course acceptance still requires each recap to be the single last step of its module.

## Modules 3, 4 and 5

| Step | Teaches | Live Azure |
|---|---|---|
| 17 | Tiers, search units, what bills, semantic ranker plans; review the search service definition; service limits | `servicestats` |
| 18 | Deploy the Northbank index; update in place or rebuild into a new version behind an alias | create and read back the index |
| 19 | Push API: actions, batching limits, one key per request, 207 and retries | push the corpus, merge a field |
| 20 | Pull pipeline: keyless Blob data source, `jsonArray` indexer, one-to-many keys, run and poll | upload, index, count |
| 21 | Skillset: language detection and key phrases, enrichment tree, dependency order, output field mappings | enriching indexer |
| 22 | Knowledge store: table, object and file projections, `/document/...` sources, lifecycle | none (offline model) |
| 23 | Governed queries: parameters, facets, highlights, hit-level governance check; shutdown and verify | governed queries |
| 24 | Recap: what each step solved, how, and what changes in production; the module's Further reading (no hands-on) | none |
| 25 | Chunking: fixed, sentence-aware and structure-aware chunkers, size and overlap, comparison | none |
| 26 | Embeddings: dot product, cosine, normalisation, Euclidean; model and dimensions must match | none |
| 27 | Vector fields, HNSW parameters, profiles, exhaustive KNN and recall@k; embed and load real vectors | embed, merge vectors, vector query |
| 28 | Integrated vectorization: Text Split, Azure OpenAI Embedding, index projections, vectorizer | chunk, embed and query in the service |
| 29 | Recap: what each step solved, how, and what changes in production; the module's Further reading (no hands-on) | none |
| 30 | Vector queries: k, exhaustive, weights; `preFilter` versus `postFilter` across shards | none |
| 31 | Hybrid search: Reciprocal Rank Fusion with k = 60, vector weights, hybrid scores | none |
| 32 | Semantic ranker: configuration, reranking of the top 50, captions, answers, limits and billing plans | add the configuration, semantic query |
| 33 | Bake-off: BM25, vector, hybrid and hybrid plus semantic on labelled questions with MRR@5 | embed, load, run all four modes |
| 35 | Recap: what each step solved, how, and what changes in production; the module's Further reading (no hands-on) | none |

## Module 6

| Step | Teaches | Live Azure |
|---|---|---|
| 36 | Approved-only and in-date on the server: structured caller clauses, server clock, send gate, hit checks; filter and OData injection | load, governed query |
| 37 | Per-user security trimming: `groupIds` with `search.in` from validated token claims; overage, no and spoofed groups; native document-level permissions | none (offline model) |
| 38 | Keyless access and least privilege: data- and control-plane roles, `disableLocalAuth`, managed identity, private endpoints (theory and cost); access-plan validator | `servicestats` with a token, a key and no credentials |
| 39 | Prompt injection inside retrieved text: neutralise, delimit and label evidence, tool authority on the server | none |
| 41 | Recap: what each step solved, how, and what changes in production; the module's Further reading (no hands-on) | none |

## Module 7

| Step | Teaches | Live Azure |
|---|---|---|
| 42 | Precision@k, Recall@k (needs complete labels), MRR and NDCG with graded relevance, against a hand-worked example | none |
| 43 | A labelled set: sources, a written grading scale, governed labels, Cohen's kappa, split by intent group, leakage checks | none |
| 44 | Groundedness versus relevance, deterministic citation fidelity, LLM-as-judge with position and verbosity bias probes, bootstrap intervals | none |
| 45 | A CI quality gate: minimums, tolerances, critical recall, paired bootstrap, regressed questions | none |
| 46 | Recap: what each step solved, how, and what changes in production; the module's Further reading (no hands-on) | none |

## Module 8

| Step | Teaches | Live Azure |
|---|---|---|
| 47 | Retrieval versus generation; evidence selection within a budget; the evidence prompt with labelled sources and citations | none |
| 48 | Empty and weak results: abstain before the model, the model's own abstention, abstention metrics | none |
| 49 | Zod validates structure, not truth: a strict schema, structured outputs, citation and number checks | none |
| 50 | The TypeScript answer API: injected search and chat, fail-closed checks, the HTTP contract, keyless Azure adapters | load, two questions through search and chat |
| 52 | Recap: what each step solved, how, and what changes in production; the module's Further reading (no hands-on) | none |

## Module 9

| Step | Teaches | Live Azure |
|---|---|---|
| 53 | Streaming the checked answer as NDJSON; parsing across chunks; the UI state machine; friendly errors | none |
| 54 | Safe rendering: text not HTML, accessible citation links, allow-listed source URLs (component tests) | none |
| 55 | The FAQ screen: loading, streaming, answered, I don't know and error states, live regions and focus; offline preview | none |
| 56 | Recap: what each step solved, how, and what changes in production; the module's Further reading (no hands-on) | none |

## Module 10

| Step | Teaches | Live Azure |
|---|---|---|
| 57 | RAG, workflows and agents; tools, actions, authorization, confirmation, approval and audit; when an agent is the wrong choice | none |
| 58 | A Northbank MCP server: strict tool schemas, governed and trimmed `search_faq` from the session, an authorized and audited action, injection-safe results | none |
| 59 | Knowledge sources and knowledge bases, reasoning effort and output mode, the retrieve action, `x-ms-query-source-authorization`, the `knowledge_base_retrieve` MCP tool | create a knowledge source and base, retrieve, delete |
| 60 | Conversation memory and threads: per-user isolation, a token-budgeted window and summary, standalone follow-up queries, memory as data that cannot call tools; Foundry conversations and threads | none |
| 61 | A multi-agent router: two specialists with their own tools, a confident classifier or trigger words or clarify, and one approval gate per user, specialist and call, used once | none |
| 62 | Recap: what each step solved, how, and what changes in production; the module's Further reading (no hands-on) | none |

## Module 11

| Step | Teaches | Live Azure |
|---|---|---|
| 63 | Tiers, replicas and partitions, search units, SLA replicas, storage and vector quotas; a costed capacity planner from fixture prices | none |
| 64 | Metrics, diagnostic settings, resource logs and KQL, throttling and p95 latency, alerts, indexer run history, alias swaps | none |
| 65 | Shutdown and verify through the course actions, the fail-closed cost banner; capstone review; course-completion checker | shutdown and verify (course actions) |
| 66 | Recap: what each step solved, how, and what changes in production; the module's Further reading (no hands-on) | none |

## Module IDs in `course.json`

Foundation modules are registered as `module-NN-<slug>` (for example `module-01-search-foundations`). The review factory uses that prefix to apply the step-template rule (five sections and 3–5 `question` blocks) to every foundation step, the live Modules 3–6, 8 and 10 and the offline Modules 7, 9 and 11 included. The advanced modules (`advanced-a1-…`, `advanced-a2-…`, `advanced-a3-…`) follow the step template too.
