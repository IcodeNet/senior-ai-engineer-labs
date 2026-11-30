# Recap: what we learned

Module 2 designs the index that the rest of the course runs on, `northbank-faq-v1`, and the queries that read it. Most decisions here are hard to undo: field attributes are largely fixed for the life of an index, and a governance field that isn't filterable can't be enforced by the server. This recap goes back over the three steps: the problem each one solves, what the course does about it, and how a team handles the same decisions in a production index.

There is no hands-on in this step. `notes.md` is yours to fill in: for each step, write the one decision you would explain in a design review.

## What each step solved

### 2.1 · Field attributes

- **The problem.** Attributes decide which data structures the service builds, so a field that turns out to need filtering, sorting or a different analyzer can't be changed in place, and `retrievable: false` is easily mistaken for access control.
- **Our approach.** Each attribute and its type rules (`key` is one retrievable `Edm.String`, no sorting on collections, no facets on `GeographyPoint`), the 32 KB limit on filterable strings, the different defaults in REST and the SDKs, and a check that says which changes need a rebuild.
- **In production?** Yes. Set every attribute explicitly in an index definition kept in source control, so REST and SDK defaults can't differ between environments, and give a field only the attributes a query needs, since each one costs storage. Treat `retrievable: false` as hiding a field from results, never as security: hidden fields still affect ranking, filters and facets.

### 2.2 · The Northbank schema

- **The problem.** If `status` and the effective and expiry dates aren't typed and filterable, the server can't enforce Northbank's approved-and-in-date rule, and someone will try to do it in the prompt.
- **Our approach.** One document per chunk with a stable key, searchable `title` and `chunk`, `sourceUri` for citations and delete-by-source, filterable `status`, `effectiveDate` and `expiryDate` as `DateTimeOffset` with `null` for open-ended, a vector placeholder for Module 4, and a schema review that catches the classic mistakes.
- **In production?** Yes, governance fields belong in the schema. Version the index name (`-v1`) and point the application at an index alias, so a rebuild with a changed schema is a new index and an alias swap rather than an outage (indexers still write to an index name, not to the alias). Add the fields later modules need (groups for trimming in Module 6, permission metadata where native document-level access applies) before the first production load, because adding a field is cheap and changing one isn't.

### 2.3 · Query syntax and OData filters

- **The problem.** Most "search is broken" tickets are a query sent to the wrong parser or a filter that doesn't match the schema, and a governance filter assembled from caller input can be widened or injected into.
- **Our approach.** The simple parser by default and full Lucene only when a query needs its operators, typed OData literals (quoted strings, unquoted `DateTimeOffset`), escaped quotes, and a governance filter built on the server from the clock and fixed clauses, then joined with `and` around any caller clauses in parentheses.
- **In production?** Yes. Never pass user text into `filter`; build it from allow-listed fields and operators (the Module 6 query builder does this), and take dates from the server clock. Keep the simple parser for user-typed queries, because full Lucene syntax lets users write expensive wildcard and regex queries.

## Check questions

```question
prompt: "Six months after launch, Northbank wants to filter FAQs by product, and `product` exists but is only `searchable`. What are your options, and what does each cost?"
answer: "Making the existing field filterable requires a rebuild. Either rebuild into `northbank-faq-v2` with the corrected schema, load it and swap the index alias, or add a new filterable field (for example `productFilter`), populate it with mergeOrUpload and switch queries to it, then clean up at the next planned rebuild."
explanation: >-
  Adding a field needs no rebuild; changing an attribute does. An alias makes the rebuild invisible to the application.
```

```question
prompt: "A developer sets `retrievable: false` on `internalNotes` and says staff-only text is now protected. Is it?"
answer: "No. The field is only hidden from results: a searchable field still matches and ranks documents, and filters and facets can still reveal its values. Content that a user may not see must be trimmed by a filter or by document-level permissions, or kept out of the index."
explanation: >-
  `retrievable` controls output, not access. Access control is Module 6.
```

```question
prompt: "Why is `filter=status eq 'approved' and effectiveDate le 2026-11-28T00:00:00Z` built on the server, and what goes wrong if the date comes from the client?"
answer: "Because it is a security boundary. A client-supplied date lets a caller ask for content that isn't in force yet, or has expired, by sending a different date, and client-supplied filter text can widen the expression. The server takes the date from its own clock and adds the clauses itself."
explanation: >-
  Every input to the governance filter must come from the server. Caller clauses are allowed only inside it, joined with `and`.
```

## Further reading

- [Search indexes in Azure AI Search (field attributes)](https://learn.microsoft.com/en-us/azure/search/search-what-is-an-index)
- [Create an index (attributes by data type)](https://learn.microsoft.com/en-us/azure/search/search-how-to-create-search-index)
- [Create a vector index](https://learn.microsoft.com/en-us/azure/search/vector-search-how-to-create-index)
- [Update or rebuild an index (changes that need no rebuild)](https://learn.microsoft.com/en-us/azure/search/search-howto-reindex)
- [Naming rules](https://learn.microsoft.com/en-us/rest/api/searchservice/naming-rules)
- [Supported data types](https://learn.microsoft.com/en-us/rest/api/searchservice/supported-data-types)
- [Add, update or delete documents (mergeOrUpload)](https://learn.microsoft.com/en-us/rest/api/searchservice/documents)
- [Vector storage in an index (vector fields)](https://learn.microsoft.com/en-us/azure/search/vector-store)
- [Lucene query syntax: Boolean operators, wildcard search and the effect of an analyzer](https://learn.microsoft.com/en-us/azure/search/query-lucene-syntax#boolean-operators)
- [Simple query syntax](https://learn.microsoft.com/en-us/azure/search/query-simple-syntax)
- [Partial term search and patterns](https://learn.microsoft.com/en-us/azure/search/search-query-partial-matching)
- [OData language overview (constants and escaping)](https://learn.microsoft.com/en-us/azure/search/query-odata-filter-orderby-syntax)
- [OData $filter syntax (operator precedence)](https://learn.microsoft.com/en-us/azure/search/search-query-odata-filter)
- [OData comparison operators](https://learn.microsoft.com/en-us/azure/search/search-query-odata-comparison-operators)
- [Security filters for trimming results](https://learn.microsoft.com/en-us/azure/search/search-security-trimming-for-azure-search)
- [Create an index alias](https://learn.microsoft.com/en-us/azure/search/search-how-to-alias)


**Microsoft Learn: training, credentials and guides**
- [Add language analyzers to string fields in a Foundry IQ (Azure AI Search) index](https://learn.microsoft.com/en-us/azure/search/index-add-language-analyzers) (Lucene and Microsoft analyzers per language)
- [Create an index for multiple languages in Foundry IQ (Azure AI Search)](https://learn.microsoft.com/en-us/azure/search/search-language-support) (language-specific fields and indexes)

**Next:** Module 3 creates the real index on Azure (paid), loads Northbank content by push and by indexer, and queries it.
