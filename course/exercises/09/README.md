# Recap: what we learned

Module 1 builds the parts of search that every later module stands on: why Northbank's answers must come from retrieval at all, how text becomes terms in an inverted index, and how BM25 orders the matches. You build each mechanism by hand so that "search didn't find it" and "why is this first?" become questions you can answer. This recap goes back over the three steps: the problem each solves, how the course does it, and what you rely on the service for in production.

There is no hands-on in this step. `notes.md` is yours to fill in: for each step, write the one decision you would explain in a design review.

## What each step solved

### 1.1 · Why retrieval for AI

- **The problem.** A model knows nothing about Northbank's current fees or which answers compliance has approved, and anything it is given can end up in an answer, so the question is what it is allowed to see.
- **Our approach.** A retrieval pipeline in which the governance filter (approved, in force today, enforced on the server) runs before ranking, and the top-ranked passages are packed into a fixed context budget without splitting or repeating them.
- **In production?** Yes, this order is the production design, and Modules 5–8 build it on Azure AI Search: filters in the query on the server, ranking by the service, and packing in the answer API. What changes is that the budget is counted in model tokens rather than characters, and the filter comes from a shared query builder (Module 6) rather than each caller.

### 1.2 · Analyzers and the inverted index

- **The problem.** "Search didn't find it" is almost always an analysis problem: the query term and the indexed term weren't the same string, and without the pipeline in your head you guess.
- **Our approach.** A tokenizer, lower-case and stopword filters (the stopword filter is the course's own choice: Azure's standard analyzer removes no stopwords by default, because its stopword list is empty), the same analyzer at indexing and query time, an inverted index with term frequencies and positions, and `any` and `all` as union and intersection over postings.
- **In production?** You don't build the index; the service does. You choose the analyzer per field (`standard.lucene` by default, a Microsoft language analyzer such as `en.microsoft` for English content, or a custom one) and check its output with the Analyze Text API before you commit. Decide early: you can only assign an analyzer when the field is created, so changing it means rebuilding the index, or adding a new field with the new analyzer and switching queries to it.

### 1.3 · BM25 ranking

- **The problem.** When a stakeholder asks why one answer ranks above another, a raw score with no explanation looks arbitrary, and raw scores used as thresholds break as content changes.
- **Our approach.** BM25 implemented from the formula and checked against hand-worked numbers: IDF for rare terms, saturation with k1, length normalisation with b, and the rule that scores rank results within one response and aren't thresholds.
- **In production?** Yes, BM25 is the service's default for full-text search, with k1 = 1.2 and b = 0.75; you can change them per index, but that needs an index update with `allowIndexDowntime`. Scores are computed per shard by default (`scoringStatistics: global` makes them consistent), and filters don't change the statistics, so never compare scores across queries, users or filters. In Module 5, BM25 becomes the lexical half of hybrid search and the semantic ranker reorders the top results.

## Check questions

```question
prompt: "A customer searches for \"cancelling a direct debit\" and the FAQ titled \"Cancel a Direct Debit\" isn't in the results. Using only Module 1, what do you check, in order?"
answer: "First the analysis: run both strings through the field's analyzer (the Analyze Text API on the service) and see whether \"cancelling\" and \"cancel\" become the same term; the standard analyzer doesn't stem, so they don't. Then whether the title field is searchable and in `searchFields`. Only then ranking."
explanation: >-
  Matching comes before ranking. If the terms never match, no amount of BM25 tuning helps; a language analyzer with stemming, or a synonym map, does.
```

```question
prompt: "A product manager asks for \"only show results with a score above 5\". What do you tell them?"
answer: "BM25 scores aren't a stable scale: they depend on the query, the shard's statistics, document lengths and everything else in the index, and filters don't change those statistics. Use the rank, or the semantic reranker's 0–4 score (Module 5) when you need a threshold."
explanation: >-
  A raw score ranks results within one response. A cut-off on it changes meaning when content is added or removed.
```

```question
prompt: "Why does the governance filter run before retrieval in the pipeline, not after the answer is written?"
answer: "Because anything retrieved can reach the model and therefore the answer. Filtering afterwards means unapproved or expired content has already been in the prompt, and removing it from the answer is unreliable. The filter must run on the server, in the query, so no caller can skip it."
explanation: >-
  Retrieval is where you control what the model is allowed to know. Every later module keeps the filter first.
```

## Further reading

- [Retrieval-augmented generation in Azure AI Search](https://learn.microsoft.com/en-us/azure/search/retrieval-augmented-generation-overview)
- [Filters in Azure AI Search](https://learn.microsoft.com/en-us/azure/search/search-filters)
- [Filters in vector queries](https://learn.microsoft.com/en-us/azure/search/vector-search-filters)
- [Analyzers for text processing](https://learn.microsoft.com/en-us/azure/search/search-analyzers)
- [Add custom analyzers (built-in analyzers and token filters)](https://learn.microsoft.com/en-us/azure/search/index-add-custom-analyzers)
- [Analyze Text (REST API)](https://learn.microsoft.com/en-us/rest/api/searchservice/indexes/analyze)
- [Configure BM25 relevance scoring](https://learn.microsoft.com/en-us/azure/search/index-ranking-similarity)
- [Semantic ranking in Azure AI Search](https://learn.microsoft.com/en-us/azure/search/semantic-search-overview)
- [Hybrid search](https://learn.microsoft.com/en-us/azure/search/hybrid-search-overview)


**Microsoft Learn: training, credentials and guides**
- [Relevance in Foundry IQ (Azure AI Search)](https://learn.microsoft.com/en-us/azure/search/search-relevance-overview) (how BM25, RRF, semantic ranking and scoring profiles combine)
- [Add scoring profiles to boost search scores](https://learn.microsoft.com/en-us/azure/search/index-add-scoring-profiles) (weighted fields and freshness, distance and magnitude functions)

**Next:** Module 2 designs a real Azure AI Search index, starting with field attributes.
