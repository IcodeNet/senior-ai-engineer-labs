# Vector queries: k, filters and weights

## Concept

Module 4 put vectors into the Northbank index. A **vector query** asks for the `k` nearest neighbours of a query vector in one or more vector fields. It sits in `vectorQueries`, next to the filter that every Northbank query carries:

```json
{
  "vectorQueries": [ { "kind": "vector", "vector": [0.013, -0.021, ...], "fields": "contentVector",
                       "k": 5, "exhaustive": false, "weight": 1 } ],
  "filter": "status eq 'approved' and effectiveDate le 2026-11-28T00:00:00Z and (expiryDate eq null or expiryDate ge 2026-11-28T00:00:00Z)",
  "vectorFilterMode": "preFilter",
  "select": "id,title,chunk,sourceUri,status",
  "top": 5
}
```

Why a senior engineer cares: `k`, the filter mode and `exhaustive` decide whether a governed query returns k approved chunks, fewer, or none. Getting them wrong looks like "the model has no answer" when the answer was in the index.

## Theory

**k and top.** `k` is how many nearest neighbours the vector query returns. A vector search always returns its k neighbours, even when they are poor matches. `top` limits the response. Keep `top` at or below `k` for a pure vector query, or the extra slots stay empty.

**Exhaustive versus approximate.** Without `exhaustive`, the query uses the field's algorithm: HNSW, which is approximate (step 4.3, Vector fields, HNSW and profiles). Setting `"exhaustive": true` on a single query compares the query vector with every vector in the field. That gives exact results and a baseline for recall, and it is slow on large indexes. Microsoft Learn also suggests it when a filter is very selective, because then only a few vectors remain to compare.

**Filters with vectors.** Vector fields are not filterable. Filters apply to the filterable non-vector fields of the same document, such as `status` and the two dates. `vectorFilterMode` decides when the filter runs:

| Mode | What happens on each shard | Result |
|---|---|---|
| `preFilter` (default on new indexes) | the filter is applied during HNSW traversal; the top k are found among matching documents | k results whenever k exist; more work for very selective filters |
| `postFilter` | the unfiltered top k are found, then non-matching ones are dropped | fast and predictable, but can return fewer than k, even none |
| `strictPostFilter` (preview) | the global unfiltered top k, then the filter | most false negatives; not in API version 2026-10-01 |

With governance, the difference matters. If the nearest chunks are drafts, `postFilter` throws away the k it found and returns nothing, even though approved answers exist. A larger `k` reduces the damage but doesn't remove it. The course uses `preFilter`: a governed RAG system needs recall more than throughput.

**Shards.** An index is split across shards, and each shard finds its own top k before the results are merged. With `postFilter`, every shard filters its own short list, so the number of results depends on where documents happen to live. The hands-on model makes this visible.

**Vector weighting.** `weight` (default 1.0, must be greater than zero) scales one vector query's contribution when several result lists are fused: two vector queries, or the vector part of a hybrid query. The text query keeps an implicit weight of 1.0. Weights act on rank-based fusion scores (step 5.2, Hybrid search and Reciprocal Rank Fusion), not on cosine similarities.

**Multiple vector queries.** One request can hold several vector queries (for example, a title vector and a chunk vector), or one query over several fields. Each one is a separate execution whose results are fused. That is the same mechanism hybrid search uses.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Quickstart: Vector search (TypeScript tab: filters, hybrid and semantic hybrid)](https://learn.microsoft.com/en-us/azure/search/search-get-started-vector) · quickstart · about 30 min · alongside this step. Runs k, filters with filterMode, hybrid and semantic hybrid queries with @azure/search-documents.
<!-- learn:end -->

## Check questions

```question
prompt: A governed vector query with k = 3 and vectorFilterMode postFilter returns no results, but approved answers exist. Why?
options:
  - The three nearest chunks were all drafts, so post-filtering removed them and nothing was left
  - Vector fields cannot be combined with filters, so the filter rejected every document
  - postFilter only works with exhaustive KNN
answer: The three nearest chunks were all drafts, so post-filtering removed them and nothing was left
explanation: >-
  postFilter finds the unfiltered top k first and filters afterwards. When the nearest neighbours fail the filter, fewer
  than k (here zero) remain. preFilter filters during traversal and returns k approved chunks whenever k exist.
```

```question
prompt: When would you set exhaustive to true on a vector query?
answer: To get the exact nearest neighbours, either as a baseline for measuring HNSW's recall or when a highly selective filter leaves few vectors to compare.
explanation: >-
  Exhaustive KNN compares the query with every vector in scope. It is exact and slow on large indexes, so it is a
  measuring tool and a fallback for small filtered sets, not a default.
```

```question
prompt: What does the weight on a vector query change?
options:
  - How much that query's ranked list counts when results are fused with other queries
  - The cosine similarity of every match, multiplied by the weight
  - The number of neighbours the query returns
answer: How much that query's ranked list counts when results are fused with other queries
explanation: >-
  Weights multiply each list's rank-based contribution in Reciprocal Rank Fusion. They don't change similarity
  scores or k, and the text part of a hybrid query keeps a weight of 1.0.
```

```question
prompt: Is a vector query with a semantic-sounding question the same thing as semantic ranking?
answer: No. A vector query retrieves nearest neighbours in embedding space; semantic ranking is a separate reranking stage over results that a query has already found.
explanation: >-
  Both work with meaning, which is why they are confused. Vector search is retrieval: it decides which documents are
  candidates. Semantic ranker (step 5.3, Semantic ranker: reranking, captions and answers) only reorders the top 50 candidates of a BM25 or RRF result and adds captions
  and answers.
source: handoff
```

## Hands-on

Implement in `index.ts`:

- `vectorQuery(vector, { k, fields, exhaustive, weight })`: validate the inputs and fill in the defaults (`contentVector`, approximate, weight 1).
- `vectorSearchRequest(queries, asOf, { filter, filterMode, top })`: always apply the governance filter (`withGovernance`), so a caller filter can only narrow it. Accept only the stable modes, and default `top` to the largest k.
- `cosine`, `exhaustiveKnn(docs, query, k, keep)`: the exact, filtered ground truth.
- `filteredKnn(docs, query, k, keep, mode, shards)`: a model of `preFilter` and `postFilter` across shards, where document i lives on shard `i % shards`.

The tests use eight chunks where the four nearest to the query are drafts. They check that `preFilter` matches the exact filtered result on one shard or two, and that `postFilter` returns nothing at k = 3, one chunk at k = 5, and two chunks when the documents are spread over two shards. Whatever the mode, a draft never comes back. This step is offline only.

## Recap and next

You can build vector queries with the right `k`, choose exhaustive search on purpose, explain why `preFilter` is the governed default and when `postFilter` loses results, and say what a weight does. **Next:** step 5.2 (Hybrid search and Reciprocal Rank Fusion) runs a BM25 query and a vector query together and fuses them with Reciprocal Rank Fusion, which you implement yourself.
