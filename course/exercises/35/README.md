# Recap: what we learned

Module 5 compares the ways Azure AI Search can find Northbank's answers: vector queries, hybrid search fused with Reciprocal Rank Fusion, and the semantic ranker on top, then measures all four modes on the same labelled questions. This recap goes through each step: the problem it solves, how the course solves it, and whether that is what you would run in production.

There is no hands-on in this step. `notes.md` is yours to fill in: for each step, write the one decision you would explain in a design review.

## What each step solved

### 5.1 · Vector queries: k, filters and weights

- **The problem.** A vector query needs the right number of neighbours, a filter that doesn't silently drop matches, and a reason to trust approximate search.
- **Our approach.** Vector queries with an explicit `k`, `exhaustive` used on purpose, the governance filter applied with `preFilter`, a model of how `postFilter` loses results across shards, and query weights.
- **In production?** Yes: `preFilter` is the recommended and default mode, because it favours recall and guarantees `k` results when they exist. Use `exhaustive: true` for very selective filters. Avoid `postFilter` (and the preview `strictPostFilter`) for governance filters, because they can return fewer matching documents than exist, and a smaller candidate set also starves the semantic ranker.

### 5.2 · Hybrid search and Reciprocal Rank Fusion

- **The problem.** BM25 wins on exact terms such as card numbers and phone numbers; vectors win on paraphrases. Neither wins everywhere, and their scores can't be compared.
- **Our approach.** Reciprocal Rank Fusion implemented by hand with k = 60, applied to the ranks rather than the scores, plus weights on the vector query and what hybrid scores mean.
- **In production?** Yes: hybrid search with the service's RRF is the usual default for RAG over prose. You don't implement RRF in production; you choose the fields, the vector query, `k` and weights, and measure. Keep plain BM25 for exact-match lookups such as ids and codes, where vectors add noise.

### 5.3 · Semantic ranker: reranking, captions and answers

- **The problem.** The first-stage ranking puts a relevant passage at position 8 when the answer prompt only takes 5.
- **Our approach.** A semantic configuration added in place, queries with captions and answers, a model of reranking the top 50 candidates, and the free and standard billing plans.
- **In production?** Yes, when measured: the semantic ranker reranks up to 50 results and often lifts the right passage into the top 5 for natural-language questions. Give it a full window (vector `k` of 50), and remember it can't promote a document the first stage missed. Move to the standard plan when the free monthly allowance is not enough, and expect a rate limit on concurrent semantic queries.

### 5.4 · The retrieval bake-off

- **The problem.** Choosing a retrieval mode by intuition or a vendor demo instead of evidence.
- **Our approach.** A bake-off of BM25, vector, hybrid and hybrid plus semantic on labelled Northbank questions, scored with MRR@5, with offline fixtures and an optional live run.
- **In production?** This is the production habit, with more questions and more metrics: Recall@5 and NDCG on a held-out set, confidence intervals and a CI gate (Module 7). Rerun the bake-off whenever the corpus, chunking, embedding model or analyzer changes, because the winner can change.

## Check questions

```question
prompt: "Hybrid search returns the right overdraft answer at position 12, and the prompt takes the top 5. Which change helps, and which doesn't?"
answer: "The semantic ranker can help, because it reranks the top 50 and position 12 is inside that window. Raising the vector weight might help too. A larger answer prompt is a cost trade-off. Nothing at the reranking stage can help if the answer isn't in the first-stage results at all."
explanation: >-
  Diagnose by stage: retrieval decides what is in the window, reranking decides the order inside it.
```

```question
prompt: "Why is preFilter the right mode for Northbank's governance filter, even though postFilter can be faster?"
answer: "preFilter applies the filter during graph traversal on each shard, so it returns k governed results whenever they exist. postFilter filters after the top k per shard and can return fewer matches than exist; for a governance filter that means silently missing approved answers."
explanation: >-
  Speed matters less than recall for a filter every query carries. Use exhaustive search when the filter is very selective.
```

```question
prompt: "A team picks hybrid plus semantic because it won the bake-off on 10 questions. What would you ask before shipping it?"
answer: "How many questions, whether they were held out, what the confidence interval on the difference is, and what it costs per query. Ten questions can't separate modes reliably; a held-out set, Recall@5 and NDCG with a paired bootstrap (Module 7) can."
explanation: >-
  The bake-off teaches the method; the numbers come from the evaluation set.
```

## Further reading

- [Create a vector query (k, exhaustive, multiple vectors, vector weighting)](https://learn.microsoft.com/en-us/azure/search/vector-search-how-to-query)
- [Add a filter to a vector query (preFilter, postFilter, strictPostFilter)](https://learn.microsoft.com/en-us/azure/search/vector-search-filters)
- [Relevance scoring in hybrid search using RRF (weighted scores)](https://learn.microsoft.com/en-us/azure/search/hybrid-search-ranking)
- [Create a hybrid query (patterns, maxTextRecallSize, troubleshooting)](https://learn.microsoft.com/en-us/azure/search/hybrid-search-how-to-query)
- [Semantic ranking: how it works, inputs, scores and limitations](https://learn.microsoft.com/en-us/azure/search/semantic-search-overview)
- [Configure semantic ranker (semantic configurations)](https://learn.microsoft.com/en-us/azure/search/semantic-how-to-configure)
- [Add semantic ranking to queries (captions, highlights)](https://learn.microsoft.com/en-us/azure/search/semantic-how-to-query-request)
- [Return a semantic answer](https://learn.microsoft.com/en-us/azure/search/semantic-answers)
- [Enable or disable semantic ranker billing (free and standard plans)](https://learn.microsoft.com/en-us/azure/search/semantic-how-to-enable-disable)
- [Service limits: semantic ranker throttling](https://learn.microsoft.com/en-us/azure/search/search-limits-quotas-capacity)

**Microsoft Learn: training, credentials and guides**
- [Design and develop a RAG solution](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/rag/rag-solution-design-and-evaluation-guide) (Azure Architecture Center: the phase-by-phase series this module's experiments follow)
- [RAG experiment accelerator](https://github.com/microsoft/rag-experiment-accelerator) (Microsoft's tool for running and comparing retrieval experiments at scale)

**Next:** Module 6 makes governance unbreakable: approved-only and effective-date filters enforced on the server, per-user security trimming, and prompt injection inside retrieved text.
