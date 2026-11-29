# Enrich with a skillset

> **Cost notice.** The live test runs an enriching indexer on the billable search service that **Set up Azure** creates (step 3.1, Provision Azure AI Search with Bicep). The two built-in skills are free for 20 documents per indexer per day; the test enriches 12. Without Azure it is skipped and the offline tests still check your code. The PDF pipeline and the custom Web API skill are checked offline only: OCR, Document Layout and image extraction bill beyond their free allowance, so nothing in this step runs them.

## Concept

A **skillset** is an enrichment pipeline that an indexer runs between cracking a document and indexing it. Each skill reads nodes of an in-memory **enrichment tree** and writes new nodes; **output field mappings** on the indexer copy chosen nodes into index fields.

```text
/document                                  (one jsonArray element, cracked)
├─ chunk, title, status, …                 source fields
├─ language        ◄─ LanguageDetectionSkill(text = /document/chunk)
└─ keyPhrases      ◄─ KeyPhraseExtractionSkill(text = /document/chunk, languageCode = /document/language)
        │
        └─ outputFieldMappings: /document/language → language, /document/keyPhrases → keyPhrases
```

PDFs need one more stage before text skills can read them. A scanned page has no text, only an image; a long manual has structure that a fixed-size split throws away. Two shapes cover most cases:

```text
OCR (scans, images in PDFs)                         Document Layout (structured PDFs)
indexer imageAction: generateNormalizedImages        indexer allowSkillsetToReadFileData: true
/document/normalized_images/*                        /document/file_data
  └─ OcrSkill → text                                   └─ DocumentIntelligenceLayoutSkill → markdown_document/*
/document/content + OCR text                                 ├─ content, sections/h1, sections/h2
  └─ MergeSkill → merged_content                             └─ SplitSkill (per section) → pages/*
       └─ SplitSkill → pages/*
            └─ index projection → one chunk document per page, parent_id = the PDF
```

Why a senior engineer cares: enrichment turns raw text into filterable, facetable metadata without a separate pipeline, but it runs only at indexing time, it bills by document, and its mistakes (a wrong path) are silent nulls.

## Theory

**Skills and their types.** Built-in skills are named by `@odata.type`. This step uses `#Microsoft.Skills.Text.LanguageDetectionSkill` (outputs `languageCode`, `languageName`, `score`) and `#Microsoft.Skills.Text.KeyPhraseExtractionSkill` (inputs `text` and optional `languageCode`; parameters `defaultLanguageCode`, `maxKeyPhraseCount`; output `keyPhrases`, ordered by importance). Both are backed by Azure Language and limit a record to 50,000 characters; longer text needs the Text Split skill first.

**Context, inputs and outputs.** A skill's `context` is the node it runs once per: `/document` runs once per document; `/document/pages/*` would run once per page (step 4.4, Integrated vectorization). An input's `source` is a path into the tree. An output lands at `<context>/<targetName>`, or `<context>/<name>` without a target name. Paths are case-sensitive: `/document/keyphrases` is not `/document/keyPhrases`.

**Execution order is a dependency graph.** The service runs a skill when the nodes it reads exist, not in the order the skills are listed. Independent skills can run in parallel. A skill that reads a path nothing produces, two skills writing the same node, or a cycle are design errors.

**Output field mappings.** Enrichments exist only in memory. Without an output field mapping they never reach the index. Field mappings (source to index) and output field mappings (tree to index) are different lists on the indexer. Targets must be top-level index fields. A source path that does not exist yields no value, which in practice means a field that stays empty.

**Billing.** Skills bound to Azure AI services are free for **20 documents per indexer per day**. Beyond that they need a billable Azure AI services resource attached to the skillset; without one, further enrichment fails rather than billing. Reprocessing counts: resetting an indexer or changing the blob makes it enrich every element again. The Text Split skill is free.

**PDFs: images first, then text.** OCR reads images, so the indexer has to create them: `imageAction` (`generateNormalizedImages`, or `generateNormalizedImagePerPage` for PDFs) needs `dataToExtract: contentAndMetadata` and `parsingMode: default`, and it writes `/document/normalized_images/*`. The OCR skill runs once per image (context `/document/normalized_images/*`, input `image`, output `text`). The Merge skill then puts that text back where each image sat: `text` from `/document/content`, `itemsToInsert` from `/document/normalized_images/*/text`, `offsets` from `/document/normalized_images/*/contentOffset`, output `mergedText`. The Split skill must chunk the merged text, not `/document/content`, or the scanned pages are lost. Without `imageAction`, the OCR skill reads a path nothing produces, which the same dependency check as above catches.

**Document Layout.** The Document Layout skill (`#Microsoft.Skills.Util.DocumentIntelligenceLayoutSkill`) reads the file itself from `/document/file_data`, which exists only when the indexer sets `allowSkillsetToReadFileData: true`. With `outputMode: oneToMany` and `outputFormat: markdown` it returns `markdown_document`, one item per section with `content` and `sections` (`h1`, `h2`, … down to `markdownHeaderDepth`). Split each section (context `/document/markdown_document/*`) so a chunk never spans two headings, and map `sections/h1` and `sections/h2` to fields for filtering and citations.

**Chunks need index projections.** A split creates many chunks per PDF; output field mappings write one document. Index projections on the skillset write one search document per chunk: `targetIndexName`, `parentKeyFieldName` (a field holding the parent's key), `sourceContext` (the chunk path, such as `/document/pages/*`) and `mappings` from tree paths to fields. `projectionMode: skipIndexingParentDocuments` keeps the PDF itself out of the chunk index. Every mapped field and the parent key must exist in the index.

**Billing for PDFs.** OCR and Document Layout are bound to Foundry Tools: free for 20 documents per indexer per day, then they need an attached billable resource. Image extraction is billed separately by the search service, per 1,000 images, with 20 free extractions a day only on the free tier.

**Custom Web API skills.** When no built-in skill fits, `#Microsoft.Skills.Custom.WebApiSkill` calls your HTTPS endpoint. The request body is `{"values": [{"recordId": "0", "data": {…inputs}}]}`, up to `batchSize` records (default 1,000), with `degreeOfParallelism` concurrent calls (1–10, default 5) and a `timeout` of at most `PT230S` (default 30 seconds). The response must have a `values` array with one record per `recordId` sent, each with `data`, `errors` and `warnings` (null is allowed). A record with an unknown `recordId` is discarded; a missing or duplicated one is not enriched. Reserved headers such as `Content-Type`, `Host` and `Accept` cannot be set in `httpHeaders`. Validate this contract in a unit test, because the service reports a broken one only as per-record warnings at indexing time.

**When not to enrich.** If the metadata already exists at the source (a language column, curated tags), map it. Key phrases are statistical, not curated: good for facets and discovery, never a governance signal.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Tutorial: Skillsets (REST tab)](https://learn.microsoft.com/en-us/azure/search/tutorial-skillset) · tutorial · about 45 min · alongside this step. Runs OCR, language detection, entity recognition and key phrases end to end over blob content.
> - [Add a custom skill to a Foundry IQ (Azure AI Search) enrichment pipeline](https://learn.microsoft.com/en-us/azure/search/cognitive-search-custom-skill-interface) · doc · about 20 min · to go deeper. Defines the inputs, outputs and endpoint settings a custom Web API skill must meet.
<!-- learn:end -->

## Check questions

```question
prompt: Which @odata.type values name the built-in key phrase and language detection skills?
options:
  - "#Microsoft.Skills.Text.KeyPhraseExtractionSkill and #Microsoft.Skills.Text.LanguageDetectionSkill"
  - "#Microsoft.Skills.KeyPhraseSkill and #Microsoft.Skills.LanguageSkill"
  - keyPhraseExtractionSkill and languageDetectionSkill
answer: >-
  #Microsoft.Skills.Text.KeyPhraseExtractionSkill and #Microsoft.Skills.Text.LanguageDetectionSkill
explanation: >-
  The REST schema needs the full type names. Shorthand such as keyPhraseExtractionSkill is fine in notes but is not a
  valid @odata.type. Check the skill reference page for the exact name and its inputs and outputs.
source: handoff
```

```question
prompt: An OCR skill sits last in the skills array, after the Merge skill that reads /document/normalized_images/*/text. The indexer has no imageAction. What happens?
answer: >-
  The order in the array is not the problem: the service orders skills by the paths they read. Without imageAction no
  normalized images exist, so OCR has nothing to read and the merge inserts nothing; set imageAction to
  generateNormalizedImages.
explanation: >-
  The skillset is a dependency graph. Array order matters only for readability. A read of a path that nothing produces
  is the real error to look for, and imageAction is what creates /document/normalized_images.
```

```question
prompt: The skills run and produce key phrases, but the keyPhrases field is null in every document. What is the most likely cause?
answer: The indexer has no output field mapping from /document/keyPhrases to keyPhrases, or its source path is misspelt, so the enrichment never leaves memory.
explanation: >-
  Enrichments are in-memory nodes. Only output field mappings, index projections or knowledge store projections persist
  them. A wrong path does not fail the run; it just leaves the field empty.
```

```question
prompt: You reset the enriching indexer three times in one day over 12 documents with no Azure AI services resource attached. What happens on the second reset?
answer: >-
  Enrichment starts failing: the free allowance is 20 documents per indexer per day, and the runs need 36.
explanation: >-
  Without a billable resource the skills do not bill, they fail. Plan reruns, use small test sets, and attach a resource
  for real volumes.
```

```question
prompt: Your custom Web API skill receives records 0, 1 and 2 and returns records 0, 1 and 7. What does the indexer do?
answer: >-
  It enriches 0 and 1, discards 7 because no record with that recordId was sent, and leaves 2 without the enrichment,
  reporting it as a warning or error.
explanation: >-
  The service matches response records to request records by recordId, not by position. Every record sent needs exactly
  one record back, with data, errors and warnings.
```

## Hands-on

Implement in `index.ts`:

- `northbankSkillset()`: the two skills as in the diagram, context `/document`, `defaultLanguageCode: "en"`, `maxKeyPhraseCount: 10`.
- `outputPath(skill, output)`: `<context>/<targetName or name>`.
- `executionOrder(skillset, sourceFields)`: check inputs and duplicate outputs, then repeatedly take the skills whose inputs exist (array order among them); name a cycle when nothing is ready.
- `getPath(tree, path)` and `enrich(source, skillset, implementations)`: an offline model of the enrichment tree, with stand-in skill implementations. It supports only the `/document` context.
- `applyOutputFieldMappings(tree, mappings, index)`: copy nodes into fields; a missing node is a warning; a target the index lacks is an error.
- `enrichIndexerDefinition()`: a second indexer over the same data source into `northbank-faq-pull-v1`, with the skillset and two output field mappings.

For PDFs (offline only):

- `pdfIndexerConfiguration(mode)` and `crackedFields(configuration)`: the indexer settings for OCR or Layout, and the paths cracking then creates.
- `ocrSkillset()` and `layoutSkillset()`: the two shapes from the diagram, projected into `northbank-pdf-chunks-v1`.
- `pdfPipelineProblems(configuration, skillset, index)`: dependency errors, a merge or split over the wrong path, and projections to fields the index lacks.
- `webApiSkillProblems(skill)`, `webApiRequest(inputs)` and `readWebApiResponse(request, response, outputs)`: the custom skill's definition, its request body, and which records of a response can be trusted.

`pipeline.ts` is a working step 3.4 (Pull from Blob storage with an indexer). With Azure set up, the live test creates the skillset and indexer, runs it and checks that every document has `language` and `keyPhrases`.

## Recap and next

You can define built-in skills by type, reason about the enrichment tree and dependency order, and persist enrichments with output field mappings, within the free allowance. For PDFs you can create images with `imageAction` and OCR them before the merge and split, or read structure with Document Layout, and project each chunk into its own search document. You can also check a custom Web API skill's `values` and `recordId` contract before it reaches an indexer. **Next:** step 3.6 (Knowledge store) covers the knowledge store, which persists the same enrichment tree to Azure Storage instead of an index.
