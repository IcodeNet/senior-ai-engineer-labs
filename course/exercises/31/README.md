# Hybrid search and Reciprocal Rank Fusion

## Concept

BM25 (step 1.3, BM25 ranking) finds exact words: product names, codes, phone numbers. Vectors (step 5.1, Vector queries: k, filters and weights) find meaning: "my card has gone missing" matches "lost or stolen card". Each misses what the other finds. **Hybrid search** runs both in one request, in parallel, and merges the two ranked lists into one with **Reciprocal Rank Fusion (RRF)**:

```text
"Am I charged if a payment takes me over my limit?"
   ├─ BM25 over title, chunk  → 1 disputes   2 international   3 overdraft#1 ...
   └─ vector over contentVector → 1 overdraft#1  2 overdraft#0  3 international ...
                         RRF: score(d) = Σ weight / (60 + rank of d in each list)
                         → 1 overdraft#1  2 international  3 disputes  4 overdraft#0 ...
```

Why a senior engineer cares: hybrid is the usual default retrieval mode for RAG. Its scores look strange (about 0.03 for a strong match), and tuning it means changing ranks and weights, not score thresholds.

## Theory

**Why ranks and not scores.** BM25 scores have no upper bound. Cosine scores in Azure AI Search fall between about 0.333 and 1. Adding or averaging them would let one scale dominate. RRF ignores the raw scores and uses only each document's **position** in each list, so no normalisation is needed.

**The formula.** For every document, Azure sums `1 / (rank + k)` over the result lists it appears in. Microsoft documents `k = 60`, a small constant that works well in experiments. This **RRF k is unrelated to the k of a vector query** (the number of neighbours). The documents are then sorted by the sum. This course counts ranks from 1. A larger RRF k flattens the differences between positions; a smaller one makes first place count for much more.

**Agreement wins.** A document that is second in both lists scores `2/62 ≈ 0.0323`. A document that is first in one list and fourth in the other scores `1/61 + 1/64 ≈ 0.0320`. A document found by only one list, even at first place, scores `1/61 ≈ 0.0164`. Fusion rewards documents that both retrievers agree on.

**Hybrid scores.** The fused `@search.score` is bounded by the number of lists: about `1/k` each, so `2/61 ≈ 0.033` for one text query plus one vector query. A score of 0.03 is a strong hybrid match. Each extra vector query or vector field adds one more parallel execution and one more list. A text query plus a vector query over two fields is three executions.

**Weights.** A vector query's `weight` multiplies that list's contribution, `weight / (k + rank)`. In API version 2026-10-01 only vector queries carry a weight; the text query keeps 1.0. The preview `hybridSearch.maxTextRecallSize` (how many BM25 results go into fusion; 1,000 by default) is another way to tune the text side, but it is not part of the stable API.

**How many results.** In a hybrid query, `top` sets the size of the fused response (50 by default without paging). The vector side contributes its `k` neighbours. For hybrid queries Microsoft Learn suggests starting with `k` between 30 and 50 and `top` between 10 and 20.

**Failure modes.** If vector results dominate, check that the text query is meaningful. If text results dominate, check that the query vector comes from the same embedding model as the documents. Filters apply to both sides of the query: governance is enforced once, in the top-level `filter`.

## Check questions

```question
prompt: In Azure AI Search's RRF, what is k = 60?
options:
  - A constant in the fusion formula 1 / (rank + k), unrelated to the number of nearest neighbours
  - The number of nearest neighbours each vector query returns
  - The maximum number of results a hybrid query can return
answer: A constant in the fusion formula 1 / (rank + k), unrelated to the number of nearest neighbours
explanation: >-
  Microsoft Learn calls this out: the RRF k is a smoothing constant, and the vector query's k is a result count. They
  share a letter and nothing else.
```

```question
prompt: Why does RRF fuse ranks instead of adding the BM25 and cosine scores?
answer: The scores are on incompatible scales (BM25 is unbounded, cosine is roughly 0.33 to 1), so adding them lets one retriever dominate; ranks are comparable without normalisation.
explanation: >-
  Rank fusion only asks "how high did each retriever place this document?". That makes it robust to score
  distributions that change from query to query.
```

```question
prompt: A hybrid result's @search.score is 0.031. Is that a weak match?
answer: No. With two fused lists the maximum is about 2/61 ≈ 0.033, so 0.031 means the document is at or near the top of both lists.
explanation: >-
  RRF scores are bounded by the number of lists, each contributing at most about 1/k. Don't apply thresholds learned
  from cosine or BM25 scores to hybrid scores.
```

```question
prompt: Hybrid search returns better candidates than either retriever alone. Has it applied semantic ranking?
answer: No. Hybrid search is retrieval plus rank fusion; semantic ranking is an optional second stage that reranks the fused top 50 with a language model.
explanation: >-
  BM25, vector and hybrid decide which documents are candidates and in what order. Semantic ranker runs after RRF,
  adds @search.rerankerScore, and can be combined with hybrid. That combination is what step 5.3 (Semantic ranker: reranking, captions and answers) builds.
source: handoff
```

```question
prompt: How do keyword, vector and hybrid retrieval differ, and where does semantic ranking fit?
answer: Keyword search matches analysed terms and ranks with BM25; vector search finds nearest neighbours in embedding space; hybrid runs both and fuses the lists with RRF; semantic ranking reranks the resulting candidates and is not a retrieval method of its own.
explanation: >-
  Keeping the four apart is the point of this module: three ways to find candidates, and one way to reorder the
  candidates that were found.
source: handoff
```

## Hands-on

Implement in `index.ts`:

- `reciprocalRank(rank, k, weight)`: `weight / (k + rank)`, with ranks from 1 and Azure's constant 60 as the default.
- `rrf(rankings, { k, top })`: fuse any number of ranked lists, optionally weighted. Record each document's rank per list. Count an id repeated within a list once. Break ties deterministically.
- `maxRrfScore(weights, k)`: the best possible fused score, which explains why hybrid scores are small.
- `hybridRequest(text, vector, asOf, { k, top, weight, filter })`: a governed hybrid request with `search`, `searchFields`, one weighted vector query and the governance filter.

The tests check the rules that Microsoft Learn documents: the k = 60 constant, sums across lists, weights as multipliers, agreement beating a single first place, and a maximum of about 0.033 for two lists. This step is offline only. Step 5.4 (The retrieval bake-off) runs hybrid queries on the live index.

## Recap and next

You implemented RRF yourself and can explain Azure's hybrid scores, the role of the k = 60 constant, and what vector weights change. **Next:** step 5.3 (Semantic ranker: reranking, captions and answers) adds the semantic ranker, a second stage that reranks the fused top 50 and returns captions and answers.

## Further reading

- [Relevance scoring in hybrid search using Reciprocal Rank Fusion (RRF)](https://learn.microsoft.com/en-us/azure/search/hybrid-search-ranking)
- [Create a hybrid query (patterns, maxTextRecallSize, troubleshooting)](https://learn.microsoft.com/en-us/azure/search/hybrid-search-how-to-query)
- [Create a vector query: vector weighting](https://learn.microsoft.com/en-us/azure/search/vector-search-how-to-query)
