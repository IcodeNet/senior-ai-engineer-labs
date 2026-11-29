# Semantic ranker: reranking, captions and answers

> **Cost notice.** The live test sends one semantic query to the billable search service that **Set up Azure** creates (step 3.1, Provision Azure AI Search with Bicep). The service uses the semantic ranker's **free plan** (`semanticSearch: 'free'` in `azure/main.bicep`), which gives a monthly allowance at no charge. Once the allowance is used up, semantic requests fail with a billing error instead of being billed. Without Azure, the live test is skipped and the offline tests still check your code.

## Concept

The semantic ranker is **not a retrieval method**. It is a second stage. A BM25, vector or hybrid query finds and orders candidates first. Then the semantic ranker takes the **top 50** of that result, scores each one against the query with Microsoft's language-understanding models, reorders them, and extracts captions and, optionally, answers:

```text
 query ──► BM25 / vector / hybrid (RRF) ──► top 50 candidates ──► semantic ranker ──► reranked results
           (retrieval: which documents)                           (L2: which order)   + captions, answers
```

Why a senior engineer cares: it is often the cheapest large relevance gain for prose content like an FAQ. But it can only reorder what retrieval found, it has its own throughput limits and billing plan, and its scores mean something different from every other score in the response.

## Theory

**What it does.** The ranker summarises each candidate from the fields in a **semantic configuration**: up to 2,000 tokens per document, with the title field limited to 128 tokens, the keyword fields to 128 tokens, and the content fields taking the rest, in priority order. It then gives each candidate a `@search.rerankerScore` from 0 (irrelevant) to 4 (answers the question completely) and sorts by it. The first-stage `@search.score` is still reported next to it. On a hybrid query the semantic ranker runs after RRF.

**What it can't do.** It never searches the corpus again. A document outside the first stage's top 50 can't be promoted, however relevant it is. It creates no text either: captions and answers are verbatim passages from your index, and no generative model is involved. A 0-to-4 reranker score is not comparable with BM25, cosine or RRF scores.

**The semantic configuration.** The index's `semantic` section holds up to 100 named configurations, with an optional default. Each one names a `titleField`, `prioritizedContentFields` and `prioritizedKeywordsFields`, at least one of them. Every field must be a searchable, retrievable text field. For Northbank the configuration uses `title` as the title and `chunk` as the content. Adding or changing a configuration needs no rebuild, but the index update (PUT) must carry the full definition. The live test therefore reads the index, adds the section and writes it back.

**The query.** `queryType: "semantic"` plus `semanticConfiguration` turns reranking on. `captions: "extractive|highlight-false"` returns a caption per result. `answers: "extractive|count-3"` returns up to three answers (at most 10) in `@search.answers`, but only when the query looks like a question and an answer-like passage exists. Search text is required: with an empty query or `*` nothing is reranked (and nothing is charged). Add a vector query and the same request becomes hybrid plus semantic. Give the vector query `k` of at least 50, so that the reranker sees a full window.

**Limits and billing.** The semantic ranker queues requests. Each search unit has a limit on concurrent requests (2 on Basic, 3 on S1, 4 on S2 and above) and on queue size. When the queue is full, requests are rejected and must be retried. Two billing plans exist. **Free** (the default on every tier) gives a monthly allowance, after which requests fail. **Standard** (Basic tier or higher) bills per request after the allowance. It is a service-level setting, `semanticSearch`, and is not available in every region.

**When it helps.** It helps with natural-language questions over information-rich prose: knowledge bases, documentation, FAQs. It helps less with keyword or code lookups, short structured fields, or when the first stage misses the right document entirely. Measure it (step 5.4, The retrieval bake-off) before paying for it, and keep the governance filter: reranking happens after filtering, so it never brings back a draft.

## Check questions

```question
prompt: Which statement about semantic ranking in Azure AI Search is true?
options:
  - It reranks the top 50 results of a BM25, vector or hybrid query and adds captions and answers
  - It is vector search with a better embedding model
  - It searches the whole index again with a language model to find documents keyword search missed
  - It replaces RRF in hybrid queries
answer: It reranks the top 50 results of a BM25, vector or hybrid query and adds captions and answers
explanation: >-
  Semantic ranking is a second stage. Retrieval (BM25, vector or hybrid with RRF) chooses the candidates; the ranker
  reorders the top 50 and extracts verbatim captions and answers. It never retrieves anything new.
source: handoff
```

```question
prompt: The right FAQ answer is 70th in the hybrid results. Will semantic ranking bring it to the top?
answer: No. Only the top 50 candidates are reranked, so the fix is better first-stage retrieval (chunking, the text query, the vector side or k), not the reranker.
explanation: >-
  The reranker cannot see beyond its window. When it seems to fail, check first whether the document was a candidate
  at all.
```

```question
prompt: A semantic query returns @search.score 0.032 and @search.rerankerScore 3.4 for the top hit. What does each number mean?
answer: 0.032 is the first-stage RRF score (high for a hybrid query); 3.4 is the semantic ranker's 0–4 relevance judgement, which decides the order.
explanation: >-
  The response reports both. Thresholds belong to one scale only: a reranker threshold of 2 means "somewhat relevant
  or better", and it says nothing about BM25 or RRF scores.
```

```question
prompt: Does a semantic answer let you skip the language model in a RAG system?
answer: Not in general. A semantic answer is a verbatim passage extracted from one document when the query looks like a question; it does not compose, combine or cite several sources.
explanation: >-
  Answers are useful as a highlighted snippet. A grounded answer that combines evidence with citations is the job of
  the RAG API that Module 8 builds.
```

```question
prompt: You add a semantic configuration to a live index. Do you need to rebuild it?
answer: No. A semantic configuration can be added or changed at any time without a rebuild, though the PUT must send the complete index definition.
explanation: >-
  That is why the live test reads the current definition, adds the semantic section, and writes the whole thing back,
  keeping fields and vector settings exactly as they are.
```

## Hands-on

Implement in `index.ts`:

- `northbankSemanticConfiguration()` and `withSemantic(index)`: add or replace the configuration and make it the default, keeping everything else and dropping the `@odata` metadata a GET returns.
- `validateSemantic(index)`: at most 100 configurations, unique names, an existing default, and text fields that exist and are searchable and retrievable.
- `semanticRequest(question, asOf, { captions, answers, vector, top })`: governed, refusing empty or `*` text, with answers from 0 to 10 and top from 1 to 50; a vector query makes it hybrid plus semantic with `k = 50`.
- `rerank(candidates, scores, window)`: a model of the reranking stage. It reorders the first 50 candidates by a 0–4 score and never adds a document.
- `parseSemantic(body)` and `semanticSearch(http, endpoint, index, request)`.

With Azure set up, the live test adds the configuration to the Northbank index, reloads the corpus, and asks "Am I charged if a payment would take me over my overdraft limit?" as a semantic query. It checks that the overdraft answer comes first, that every hit is approved, and that every reranker score is between 0 and 4.

## Recap and next

You can explain semantic ranking as a reranking stage, distinct from vector and hybrid retrieval. You can configure it in place, query it with captions and answers, and say when it helps and what it costs. **Next:** step 5.4 (The retrieval bake-off) puts BM25, vector, hybrid and hybrid plus semantic side by side on labelled Northbank questions and measures them.

## Further reading

- [Semantic ranking: how it works, inputs, scores and limitations](https://learn.microsoft.com/en-us/azure/search/semantic-search-overview)
- [Configure semantic ranker (semantic configurations)](https://learn.microsoft.com/en-us/azure/search/semantic-how-to-configure)
- [Add semantic ranking to queries (captions, highlights)](https://learn.microsoft.com/en-us/azure/search/semantic-how-to-query-request)
- [Return a semantic answer](https://learn.microsoft.com/en-us/azure/search/semantic-answers)
- [Enable or disable semantic ranker billing (free and standard plans)](https://learn.microsoft.com/en-us/azure/search/semantic-how-to-enable-disable)
- [Service limits: semantic ranker throttling](https://learn.microsoft.com/en-us/azure/search/search-limits-quotas-capacity)
