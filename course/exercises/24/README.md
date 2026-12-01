# Recap: what we learned

Module 3 takes the Northbank index from a design on paper to a real, keyless service on Azure, loaded two ways, enriched, queried under governance, and then shut down with a verified zero. This recap goes through each step: the problem it solves, how the course solves it, and whether that is what you would run in production.

There is no hands-on in this step. `notes.md` is yours to fill in: a good exercise is to write, for each step, the one decision you would explain in a design review.

## What each step solved

### 3.1 · Provision Azure AI Search with Bicep

- **The problem.** A billable service has to be created reproducibly, without keys, with its cost visible before it exists, and with a teardown you can prove.
- **Our approach.** One Bicep template in one tagged resource group: Basic tier with one search unit, `disableLocalAuth: true`, a system-assigned identity, and the free semantic ranker plan. Set-up and shutdown are typed-confirmation actions, the cost banner fails closed, and only **Verify cost is zero** clears it.
- **In production?** The pattern is right: infrastructure as code, keyless access and managed identity are what production uses. Three things change. Deployments run from a pipeline with a what-if preview and an approval, not from a laptop. Each environment (dev, test, prod) gets its own resource group or subscription. And a single replica has no SLA: a Dedicated service needs at least two replicas for a query SLA and three for queries plus indexing. Serverless has a read-write SLA for its whole lifetime. Size from measured load (Module 11).

### 3.2 · Create the Northbank index on Azure

- **The problem.** Some schema changes apply in place and others need a rebuild, and finding out from a failed PUT on a live index is too late.
- **Our approach.** Classify each change before sending it (add a field: in place; change a field's type or attributes: rebuild). Rebuild into a new versioned index and switch an alias.
- **In production?** Yes. Versioned indexes behind an alias are the production pattern, and index aliases are generally available. Keep the old index until the new one is verified, and point applications only at the alias.

### 3.3 · Load the index with the push API

- **The problem.** Loading must respect batch limits, report per-document failures and retry only what can succeed.
- **Our approach.** Batches within the documented limits, one action per key per request, `mergeOrUpload` for idempotent loads, a 207 read document by document, and retries with backoff for throttling and transient errors only.
- **In production?** Yes, for data your application owns or must index with low latency. In code, the Azure SDKs' buffered sender does the batching and retries for you. Add a dead-letter path for documents that keep failing and a metric for the failure rate. Switch to an indexer (3.4) when the data already lives in a supported source and minutes of delay are acceptable.

### 3.4 · Pull from Blob storage with an indexer

- **The problem.** Loading files from storage without writing and running a loading loop.
- **Our approach.** A keyless `azureblob` data source (the service's managed identity has Storage Blob Data Reader), a `jsonArray` indexer that turns each array element into a document, and a poll that tells "accepted" from "succeeded".
- **In production?** Yes, when the source is supported and near-real-time isn't required. Add a schedule, change detection and deletion detection (for example soft delete on the blobs), and monitor run history, not only the last status. Indexers have run-time limits per tier, so a large corpus needs scheduling or parallel indexers. When updates must appear in seconds, push them instead.

### 3.5 · Enrich with a skillset

- **The problem.** The index needs fields that don't exist in the source (language, key phrases), and PDFs need text and chunks from scans and structured layouts, without writing a separate enrichment service.
- **Our approach.** Built-in Language Detection and Key Phrase Extraction skills, reasoning about the enrichment tree and dependency order, and output field mappings into the index, all within the free allowance of 20 documents per indexer per day. For PDFs, `imageAction` with OCR before the Merge and Split skills, or Document Layout over `file_data` split per section, with index projections that write each chunk and its headings to its own search document. A custom Web API skill's contract (`values` records matched by `recordId`) is checked offline.
- **In production?** Partly. Built-in skills are a sound choice for standard enrichments, but production volumes need a billable Azure AI services (Foundry) resource attached to the skillset. The enrichment cache, which reuses unchanged enrichments between runs, is in **preview**. Image extraction bills per 1,000 images on top of OCR and Layout. A custom Web API skill is the usual way to add your own logic inside the pipeline. Do the enrichment upstream instead when it needs a specific model version, or has to be tested and versioned with your own code.

### 3.6 · Knowledge store

- **The problem.** Enrichments are sometimes needed outside search: in analytics, reports or other applications.
- **Our approach.** An offline model of table, object and file projections, their `/document/...` sources and projection groups, and what remains (and bills) in Storage after the indexer is gone.
- **In production?** Only when something consumes the projections. A knowledge store isn't a backup of the index. It needs its own lifecycle and its own deletion, because it lives in a storage account that outlasts the search objects. If nothing reads it, leave it out.

### 3.7 · Query the live index, then shut down

- **The problem.** Querying the live index the way the application will, with governance on every request, and stopping the bill with proof.
- **Our approach.** Explicit query parameters, facets and highlights, the governance filter on every request and a hit-level check on every result. Then **Shut down Azure** deletes the course resource group and purges the soft-deleted Azure OpenAI account, and **Verify cost is zero** sweeps the subscription by tag.
- **In production?** The query side becomes the server-side query builder of step 6.1, with the gate and hit check. Production services aren't shut down between sessions. They are scaled, monitored and alerted on (Module 11). For dev and test environments, automate the same delete-and-verify on a schedule. Budget alerts notify you, but they never cap spending.

## Check questions

```question
prompt: A colleague proposes running the production Northbank index on one Basic replica because the course does. What is missing?
answer: An SLA and resilience. A Dedicated service needs at least two replicas for a query SLA and three for queries plus indexing, and a single replica can be briefly unavailable during maintenance. Size the replicas from measured load, or use Serverless, which has a read-write SLA for its lifetime.
explanation: >-
  The course uses one unit to keep the cost of learning low. Production sizing is a separate decision (Module 11).
```

```question
prompt: When would you choose the push API over a Blob indexer for Northbank, and the other way round?
answer: Push when the application owns the data or changes must be searchable within seconds; an indexer when the content already lives in a supported source such as Blob storage and minutes of delay are acceptable, so the service does the loading, scheduling and change detection.
explanation: >-
  Both can feed the same index. Many systems use an indexer for bulk content and push for urgent updates.
```

```question
prompt: Which parts of Module 3's design carry into production unchanged, and which do not?
answer: Unchanged are infrastructure as code, keyless access with managed identities, versioned indexes behind an alias, idempotent batched loading and governance on every query. What changes is where deployments run (a pipeline with approvals), the replica count for an SLA, billable enrichment and environment-specific teardown.
explanation: >-
  A good design review separates the patterns from the course's cost-saving choices.
```

## Further reading

**Service, tiers and costs (3.1)**
- [Choose a pricing model and service tier](https://learn.microsoft.com/en-us/azure/search/search-sku-tier)
- [Plan and manage costs (and delete to stop billing)](https://learn.microsoft.com/en-us/azure/search/search-sku-manage-costs)
- [Reliability: replicas and the SLA](https://learn.microsoft.com/en-us/azure/reliability/reliability-foundry-iq)
- [Enable or disable semantic ranker billing](https://learn.microsoft.com/en-us/azure/search/semantic-how-to-enable-disable)
- [Get Service Statistics](https://learn.microsoft.com/en-us/rest/api/searchservice/get-service-statistics/get-service-statistics)
- [Data plane REST API versions](https://learn.microsoft.com/en-us/rest/api/searchservice/search-service-api-versions)

**Indexes and loading (3.2–3.3)**
- [Create an index: field attributes and defaults](https://learn.microsoft.com/en-us/azure/search/search-how-to-create-search-index)
- [Update or rebuild an index, including updating content and status codes](https://learn.microsoft.com/en-us/azure/search/search-howto-reindex)
- [Index aliases](https://learn.microsoft.com/en-us/azure/search/search-how-to-alias)
- [Create a vector index (what can change without a rebuild)](https://learn.microsoft.com/en-us/azure/search/vector-search-how-to-create-index)
- [Load data into a search index](https://learn.microsoft.com/en-us/azure/search/search-how-to-load-search-index)
- [Documents - Index (REST)](https://learn.microsoft.com/en-us/rest/api/searchservice/documents)
- [Tutorial: optimise indexing with the push API](https://learn.microsoft.com/en-us/azure/search/tutorial-optimize-indexing-push-api)

**Indexers, skills and the knowledge store (3.4–3.6)**
- [Index data from Azure Blob Storage](https://learn.microsoft.com/en-us/azure/search/search-how-to-index-azure-blob-storage)
- [Index JSON blobs and files (parsing modes)](https://learn.microsoft.com/en-us/azure/search/search-how-to-index-azure-blob-json)
- [Indexing blobs to produce multiple search documents (keys)](https://learn.microsoft.com/en-us/azure/search/search-how-to-index-azure-blob-one-to-many)
- [Connect to Azure Storage using a managed identity (roles per task)](https://learn.microsoft.com/en-us/azure/search/search-howto-managed-identities-storage)
- [Put Blob (REST)](https://learn.microsoft.com/en-us/rest/api/storageservices/put-blob) and [Authorize with Microsoft Entra ID](https://learn.microsoft.com/en-us/rest/api/storageservices/authorize-with-azure-active-directory)
- [Skillset concepts](https://learn.microsoft.com/en-us/azure/search/cognitive-search-working-with-skillsets)
- [Language Detection skill](https://learn.microsoft.com/en-us/azure/search/cognitive-search-skill-language-detection)
- [Key Phrase Extraction skill (and its billing note)](https://learn.microsoft.com/en-us/azure/search/cognitive-search-skill-keyphrases)
- [Map enriched output to index fields (output field mappings)](https://learn.microsoft.com/en-us/azure/search/cognitive-search-output-field-mapping)
- [Reference enrichments with paths](https://learn.microsoft.com/en-us/azure/search/cognitive-search-concept-annotations-syntax)
- [Attach a billable Azure AI services resource to a skillset](https://learn.microsoft.com/en-us/azure/search/cognitive-search-attach-cognitive-services)
- [OCR cognitive skill](https://learn.microsoft.com/en-us/azure/search/cognitive-search-skill-ocr)
- [Document Layout skill](https://learn.microsoft.com/en-us/azure/search/cognitive-search-skill-document-intelligence-layout)
- [Custom Web API skill in a Foundry IQ (Azure AI Search) enrichment pipeline](https://learn.microsoft.com/en-us/azure/search/cognitive-search-custom-skill-web-api)
- [Configure an enrichment cache (preview)](https://learn.microsoft.com/en-us/azure/search/enrichment-cache-how-to-configure)
- [Knowledge store concepts](https://learn.microsoft.com/en-us/azure/search/knowledge-store-concept-intro)
- [Knowledge store projections](https://learn.microsoft.com/en-us/azure/search/knowledge-store-projection-overview)
- [Define projections (examples)](https://learn.microsoft.com/en-us/azure/search/knowledge-store-projections-examples)
- [Shaper skill](https://learn.microsoft.com/en-us/azure/search/cognitive-search-skill-shaper)

**Queries (3.7)**
- [Search Documents (REST): request parameters](https://learn.microsoft.com/en-us/rest/api/searchservice/documents/search-post)
- [Full-text query: create a query](https://learn.microsoft.com/en-us/azure/search/search-query-create)
- [Filters in keyword search](https://learn.microsoft.com/en-us/azure/search/search-filters)
- [Add faceted navigation](https://learn.microsoft.com/en-us/azure/search/search-faceted-navigation)
- [Hit highlighting](https://learn.microsoft.com/en-us/azure/search/search-pagination-page-layout#hit-highlighting)

**Microsoft Learn: training, credentials and guides**
- [Create a knowledge mining solution with Azure AI Search](https://learn.microsoft.com/en-us/training/modules/ai-knowldge-mining/) (module with an exercise: indexing, AI skills, search and a knowledge store)
- [Extract text and information from images by using AI enrichment](https://learn.microsoft.com/en-us/azure/search/cognitive-search-concept-image-scenarios) (how-to: OCR and image analysis skills, with Text Merge feeding the image text to text skills)

**Next:** Module 4 starts on chunking: why the unit of retrieval decides answer quality.
