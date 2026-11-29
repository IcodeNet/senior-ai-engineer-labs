# Recap: what we learned

Module 4 turns Northbank's answers into retrievable units and vectors: chunks of the right size, embeddings compared with the right metric, vector fields tuned for recall, and the service doing the chunking and embedding itself. This recap goes through each step: the problem it solves, how the course solves it, and whether that is what you would run in production.

There is no hands-on in this step. `notes.md` is yours to fill in: for each step, write the one decision you would explain in a design review.

## What each step solved

### 4.1 · Why chunk: three chunkers compared

- **The problem.** A whole FAQ page is too coarse to retrieve and too long to put in a prompt; a sentence is too small to answer anything. The unit of retrieval decides answer quality.
- **Our approach.** Three chunkers (fixed size with overlap, sentence-aware, structure-aware on headings), compared on how many chunks they produce, how much they keep together and what they cost in tokens.
- **In production?** The comparison is the production habit: choose by measuring recall on your labelled questions (Module 7), not by a default. For prose FAQs, structure-aware chunking with a size cap is usually the right start. In the service, the Text Split skill chunks by pages or sentences, and the Document Layout skill chunks by document structure for PDFs and Office files; switch to those when the content isn't already clean text.

### 4.2 · Embeddings and similarity

- **The problem.** Vectors only help if query and document are compared the right way, with the same model and the same number of dimensions.
- **Our approach.** Cosine, dot product and Euclidean distance implemented and compared, normalisation shown to make cosine and dot product rank the same, and a check that query and index share a model and dimensions.
- **In production?** Yes, as a rule: one embedding model and version per index, recorded with the index, and a full re-embed and rebuild when it changes. Use the metric the model is trained for (cosine for Azure OpenAI's text-embedding models). The arithmetic itself belongs to the service in production, but knowing it is how you debug a bad vector result.

### 4.3 · Vector fields, HNSW and profiles

- **The problem.** Exact nearest-neighbour search over every vector is too slow at scale, and approximate search can miss the right answer.
- **Our approach.** Vector fields, an HNSW algorithm configuration and profiles, recall@k measured against exhaustive KNN, and real embeddings loaded live.
- **In production?** Yes: HNSW with recall measured against an exhaustive baseline on your own data is the production approach. Two additions matter at scale. Built-in scalar or binary quantization cuts vector memory and disk use, with oversampling and rescoring to recover quality, and Microsoft recommends it for most indexes. And `stored: false` on vectors nobody retrieves saves storage. Tune `m`, `efConstruction` and `efSearch` only when recall or latency measurements say so.

### 4.4 · Integrated vectorization

- **The problem.** Chunking and embedding in application code means a second pipeline to run, keep in step with the index, and repeat at query time.
- **Our approach.** Integrated vectorization: a skillset with Text Split and the Azure OpenAI Embedding skill, index projections that write one search document per chunk, and a vectorizer so queries are embedded by the service with the same model.
- **In production?** Often, yes: integrated vectorization is generally available, keeps indexing and query embedding on one model, and removes a custom pipeline. Keep your own pipeline when you need chunking logic the skills can't express, a model the service can't call, or embeddings you must version and test in your own code. Either way, the embedding deployment's quota and cost are now part of indexing.

## Check questions

```question
prompt: "Your team wants to switch from text-embedding-3-small to a new embedding model for better quality. What has to happen to the Northbank index, and how do you decide whether to do it?"
answer: "Every chunk must be re-embedded with the new model and loaded into a new index (behind an alias), because query and document vectors must come from the same model and dimensions. Decide by measuring recall and NDCG on the labelled set with both models before switching."
explanation: >-
  Mixing models in one index silently breaks similarity. The alias pattern from step 3.2 makes the switch reversible.
```

```question
prompt: "Vector memory is the largest cost of the Northbank index. What do you try first, and how do you protect quality?"
answer: "Built-in scalar or binary quantization on the vector fields, with oversampling and rescoring against the original vectors to offset the loss; measure recall@k against exhaustive KNN before and after."
explanation: >-
  Microsoft recommends built-in quantization for most indexes because it shrinks memory and disk with little effort. Measure; don't assume.
```

```question
prompt: "When is integrated vectorization the wrong choice for Northbank?"
answer: "When chunking needs logic the built-in skills can't express, when the embedding model isn't one the service can call, or when embeddings must be versioned and tested in application code. Then a custom pipeline that pushes vectors is the better fit."
explanation: >-
  Integrated vectorization removes a pipeline; it doesn't remove the need to measure. Both routes end with the same recall checks.
```

## Further reading

- [Chunk large documents for RAG and vector search](https://learn.microsoft.com/en-us/azure/search/vector-search-how-to-chunk-documents)
- [Text Split skill (pages, overlap, units)](https://learn.microsoft.com/en-us/azure/search/cognitive-search-skill-textsplit)
- [Azure OpenAI Embedding skill (input limits)](https://learn.microsoft.com/en-us/azure/search/cognitive-search-skill-azure-openai-embedding)
- [Relevance in vector search (similarity metrics)](https://learn.microsoft.com/en-us/azure/search/vector-search-ranking)
- [Generate embeddings with Azure OpenAI](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/embeddings)
- [Generate embeddings for search queries and documents](https://learn.microsoft.com/en-us/azure/search/vector-search-how-to-generate-embeddings)
- [Migrate embedding models](https://learn.microsoft.com/en-us/azure/search/vector-search-how-to-migrate-embedding-models)
- [Create a vector index (algorithms, profiles, HNSW parameters)](https://learn.microsoft.com/en-us/azure/search/vector-search-how-to-create-index)
- [Vector indexes and field attributes](https://learn.microsoft.com/en-us/azure/search/vector-store)
- [Vector index size and limits](https://learn.microsoft.com/en-us/azure/search/vector-search-index-size)
- [Create a vector query (exhaustive, filters)](https://learn.microsoft.com/en-us/azure/search/vector-search-how-to-query)
- [Integrated vectorization](https://learn.microsoft.com/en-us/azure/search/vector-search-integrated-vectorization)
- [Define an index projection for parent-child indexing](https://learn.microsoft.com/en-us/azure/search/search-how-to-define-index-projections)
- [Azure OpenAI vectorizer](https://learn.microsoft.com/en-us/azure/search/vector-search-vectorizer-azure-open-ai)
- [Configure a vectorizer](https://learn.microsoft.com/en-us/azure/search/vector-search-how-to-configure-vectorizer)
- [Compress vectors using scalar or binary quantization](https://learn.microsoft.com/en-us/azure/search/vector-search-how-to-quantization)
- [Chunk and vectorize by document structure (Document Layout skill)](https://learn.microsoft.com/en-us/azure/search/search-how-to-semantic-chunking)

**Microsoft Learn: training, credentials and guides**
- [RAG generate embeddings phase](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/rag/rag-generate-embeddings) (Azure Architecture Center: choosing and evaluating an embedding model)
- [RAG chunk enrichment phase](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/rag/rag-enrichment-phase) (Azure Architecture Center: cleaning chunks and adding metadata)

**Next:** Module 5 compares retrieval modes on the same labelled questions: vector, hybrid with Reciprocal Rank Fusion, and the semantic ranker.
