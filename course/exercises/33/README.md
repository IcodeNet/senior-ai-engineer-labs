# The retrieval bake-off

> **Cost notice.** The live test embeds the 12 Northbank chunks and 10 questions with the Azure OpenAI deployment (a fraction of a cent of tokens). It sends 40 queries to the billable search service that **Set up Azure** creates (step 3.1, Provision Azure AI Search with Bicep), and 10 of them use the semantic ranker's free monthly allowance. Without Azure, the live test is skipped and the offline bake-off runs from fixtures.

## Concept

Steps 5.1–5.3 built four ways to retrieve evidence. Which one should Northbank Support use? You don't decide that from a demo query. You run a **bake-off**: the same labelled questions through every mode, scored with the same metric.

```text
10 labelled questions
├─► BM25 ──────────────┐
├─► vector ────────────┤
├─► hybrid (RRF) ──────┤
└─► hybrid + semantic ─┘
                       │
                       ▼
                MRR@5 per mode
                       │
                       ▼
             choose, with evidence
```

Why a senior engineer cares: retrieval quality is the ceiling on answer quality. A measured comparison turns "hybrid plus semantic is best" from a claim into evidence, and shows where each mode fails.

## Theory

**A labelled set.** Each question lists every approved, in-date FAQ answer that answers it (by slug, such as `overdraft-fees`). The set mixes **exact** questions (a phone number, "120 days", "EAR"), **paraphrases** ("my card has gone missing") and plain questions. A set made only of one kind would decide the result in advance.

**The metric: MRR@5.** For each question, the reciprocal rank is `1 / position` of the first relevant answer in the top 5, or 0 when none is there. MRR@5 is the mean over the questions. It rewards putting a right answer first, which is what a RAG prompt with a few passages needs. It is deliberately simple: it ignores every relevant answer after the first and treats relevance as yes or no. **Module 7** covers Precision@5, Recall@5 and NDCG, which measure the rest.

**What the fixtures show.** The offline fixtures are synthetic but shaped like real results:

| Mode | MRR@5 | Typical failure |
|---|---|---|
| BM25 | 0.650 | paraphrases: "payment" matches the disputes answer before the overdraft one |
| vector | 0.667 | exact strings: a phone-number question lands on international payments |
| hybrid | 0.850 | RRF keeps what both lists agree on |
| hybrid + semantic | 0.900 | reranking promotes the passage that answers the question |

One question (q10) scores 0 in every mode, because neither BM25 nor the vector query retrieved the disputes answer. Semantic ranking can't fix that: it only reorders candidates. A failure that appears in every mode points at retrieval inputs (chunking, the content itself, the embedding model), not at the ranking mode.

**Reading a bake-off honestly.** Ten questions are enough to show the mechanics, not to make a production decision. Report the per-question ranks as well as the mean. Keep the labelled set separate from anything you tune on. Remember the costs: semantic ranking adds latency, a queue limit, and requests from the free allowance or the standard plan. When two modes tie, prefer the cheaper one.

**Live runs.** The live bake-off sends the same governed requests to the service: BM25, vector (`k = 5`), hybrid (vector `k = 50`, `top = 5`) and hybrid plus semantic. Real numbers will differ from the fixtures: they depend on the embedding model and on how the service fuses and reranks. The method stays the same, and every hit is checked against governance, so a draft or retired answer stops the run.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Information retrieval (Azure Architecture Center)](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/rag/rag-information-retrieval) · guide · about 30 min · alongside this step. Covers index configuration, search types, reranking and retrieval evaluation, the method behind the bake-off.
<!-- learn:end -->

## Check questions

```question
prompt: Hybrid plus semantic scores 0.90 MRR@5 and hybrid scores 0.85 on ten questions. What should you conclude?
options:
  - Hybrid plus semantic looks better on this set; confirm on more held-out questions and weigh its latency and cost
  - Semantic ranking is proven to be 6% better in production
  - The difference shows that vector search is not needed
answer: Hybrid plus semantic looks better on this set; confirm on more held-out questions and weigh its latency and cost
explanation: >-
  With ten questions, one question moving from rank 2 to rank 1 changes MRR by 0.05. A bake-off is evidence for a
  decision, and the decision also needs the cost side.
```

```question
prompt: Why does q10 score 0 in all four modes, and why can't semantic ranking help?
answer: Neither the BM25 nor the vector query retrieved the relevant chunk, and semantic ranking only reorders the candidates the first stage returned.
explanation: >-
  This is the distinction between semantic ranking and retrieval in practice: a reranker raises precision among the
  candidates, and only retrieval can raise recall.
source: handoff
```

```question
prompt: What does MRR@5 measure, and what does it ignore?
answer: How high the first relevant answer appears in the top 5, averaged over questions; it ignores any further relevant answers and graded relevance.
explanation: >-
  That makes it a good first metric for "is a right passage near the top?". Precision@5, Recall@5 and NDCG (Module
  7) measure the rest.
```

```question
prompt: Which needs labelled ground truth for all relevant documents, Precision@5 or Recall@5?
options:
  - Recall@5
  - Precision@5
  - Neither; both work without labels
answer: Recall@5
explanation: >-
  Recall divides by the number of relevant documents, so you must know all of them. Precision only needs a judgement
  on the five you returned. The bake-off's labels list every relevant answer, which is what Module 7 builds on.
source: handoff
```

```question
prompt: In a live bake-off a mode returns a retired answer. What should happen?
answer: The run must stop as a governance breach. Retrieval quality is never scored on results that the governance filter should have excluded.
explanation: >-
  Every mode carries the same governance filter. A leaked document means the filter or the index is wrong, which
  matters more than any MRR difference.
```

## Hands-on

`bakeoff.ts` holds the labelled questions and the fixtures. `retrieval.ts` provides RRF, reranking, embeddings, the four governed request bodies and a search call from steps 4.3, 5.2 and 5.3. Implement in `index.ts`:

- `slugOf(keyOrUri)` and `reciprocalRankAtK(ranked, relevant, k)`.
- `fixtureRankings(run)`: BM25 and vector as given, hybrid by RRF, then hybrid plus semantic by reranking the fused list.
- `bakeOff(questions, rankings, k)`: MRR@k, coverage, and the first relevant rank per question for every mode. Then `winner(result)` (a tie goes to the cheaper mode) and `bakeOffTable(result)`.
- `liveRankings(http, env, index, questions, asOf)`: one embedding call, four governed requests per question, and a governance check on every hit.

Offline, the tests check the table above exactly. With Azure set up, the live test adds the semantic configuration, loads and embeds the corpus, runs all four modes on the ten questions and prints the bake-off table. It asserts only that the run is governed and well formed. The numbers are yours to read.

## Recap and next

> **Before you stop.** If you set up Azure, run **Shut down Azure** and then **Verify cost is zero** in the Actions tab whenever you stop working: the search service bills every hour it exists. Keep the resources only if you continue straight to the next live step.

You compared four retrieval modes on labelled questions with a named metric, saw where each one fails, and saw why reranking can't repair missed retrieval. **Next:** step 5.5 (Recap: what we learned) goes back over the module, step by step, with what changes in production. Then Module 6 makes governance unbreakable: approved-only and effective-date filters enforced on the server, per-user security trimming, and prompt injection inside retrieved text.
