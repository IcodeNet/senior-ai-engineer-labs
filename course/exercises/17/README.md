# Provision Azure AI Search with Bicep

> **Cost notice.** From this step the course can create real, billable Azure resources. Nothing is created until you run **Set up Azure** and type `create`. Azure AI Search Basic is billed for every hour it exists; Azure OpenAI is billed per token; Blob storage is billed per GB and per operation. While anything may exist, a red cost banner shows on every lesson. Shut down with **Shut down Azure**, then **Verify cost is zero** (step 3.7, Query the live index, then shut down). Without Azure, the live tests are skipped and the offline tests still check your code.

## Concept

Module 2 designed the Northbank index on your machine. Module 3 makes it real: a search service in Azure, the index on it, documents loaded two ways (push and pull), and queries against it. This step is about the service itself: what you are renting, what it costs per hour, and how one Bicep file creates it with no keys anywhere.

```text
azure/main.bicep  ──►  one resource group, tagged course=senior-ai-engineer-labs
                       ├─ Azure AI Search, Basic, 1 search unit, system-assigned identity, keys off
                       ├─ Azure OpenAI (S0): "embed" and "chat" deployments, keys off
                       ├─ Storage account (StorageV2, LRS): container "northbank-faq", shared keys off
                       └─ role assignments: you → search, OpenAI, blobs; search identity → blobs (read), OpenAI (use)
```

Why a senior engineer cares: the tier decides features, limits and the bill, and most of it cannot be changed later without rebuilding. Infrastructure as code makes the decision reviewable, repeatable and removable.

## Theory

**Pricing models and tiers.** Azure AI Search has two pricing models. **Dedicated** tiers (Free, Basic, Standard S1–S3, Storage Optimized L1–L2) give you fixed capacity in **search units**. **Serverless** is consumption-based (compute units and GB stored), has no replicas or partitions to set, and cannot be migrated to or from the dedicated tiers. The course uses dedicated Basic, so the cost model is simple and visible.

**Search units: replicas × partitions.** Partitions hold storage and indexing capacity; replicas serve queries and give availability. A service starts at one of each, one search unit, and adding either multiplies the hourly rate linearly: three replicas cost three times one. Basic supports up to three replicas. Billing is per search unit per hour, around the clock, whether you query or not. There is no pause: only deleting the service stops the charge.

**Why Basic, not Free.** Free is shared, limited, cannot scale, can be deleted after inactivity and, critically here, has **no managed identity for outbound indexer access**. The pull pipeline (steps 3.4–3.5) and integrated vectorization (step 4.4, Integrated vectorization) need the service's own identity to read Blob storage and call Azure OpenAI without keys. Basic is the cheapest tier that supports that. You can switch between Basic and Standard later; other tier changes need a new service and a rebuild.

**The semantic ranker plan.** The ranker is a premium feature with two plans: **free** (the default; a monthly allowance, then requests fail with a billing error) and **standard** (pay as you go after the allowance; Basic or higher). Charges occur only for `queryType=semantic` requests with a non-empty search string. The course pins `semanticSearch: 'free'`, so a runaway loop fails instead of billing. From Search REST `2026-04-01`, agentic retrieval has its own billing consent (`knowledgeRetrieval`), separate from the ranker.

**Keyless by construction.** `disableLocalAuth: true` on search and Azure OpenAI, and `allowSharedKeyAccess: false` on storage, mean API keys and account keys do not work at all. You call the data planes with Microsoft Entra ID tokens from `az`, authorised by role assignments. The search service's **system-assigned identity** gets **Storage Blob Data Reader** on the storage account and **Cognitive Services OpenAI User** on Azure OpenAI: least privilege for what indexers do. Role assignments are scoped to resources inside the course group, so deleting the group deletes them too.

**What costs money.**

| Resource | Billed by | Stops when |
|---|---|---|
| Search, Basic, 1 unit | every hour it exists | the service is deleted |
| Azure OpenAI deployments | tokens sent and received | you stop calling them (the account itself has no hourly charge) |
| Built-in AI skills (key phrases, language) | 20 documents per indexer per day free; beyond that they need a billable Azure AI services resource, otherwise they fail | – |
| Storage account | GB stored per month and operations | it is deleted |
| Role assignments, resource group, budgets | free | – |

**Failure modes.** A forgotten Basic service costs a day's charge every day. Quota errors part-way through set-up leave what was already created running. A 403 straight after set-up usually means role assignments have not propagated yet: wait a few minutes. Budgets notify; they never stop spending.

**When not to do this.** If you only need to try queries once, the Azure portal's import wizard is faster. Use Bicep when the environment must be reviewed, repeated and torn down with confidence.

## Check questions

```question
prompt: A Basic service has 1 replica and 1 partition. You add 2 replicas for availability. What happens to the hourly charge?
options:
  - It stays the same, because replicas only serve queries
  - It triples, because cost is per search unit and units are replicas × partitions
  - It doubles, because only the added replicas are billed at half rate
answer: It triples, because cost is per search unit and units are replicas × partitions
explanation: >-
  Dedicated tiers bill per search unit per hour, and units are replicas multiplied by partitions. Three replicas and one
  partition are three units, so three times the hourly rate, every hour, whether queried or not.
```

```question
prompt: Why does the course provision Basic rather than the Free tier, even for a short lab?
answer: Free has no managed identity for outbound indexer access, so a keyless indexer could not read Blob storage or call Azure OpenAI; Basic is the cheapest tier that can.
explanation: >-
  Free is also shared, unscalable and can be deleted after inactivity. The decisive point for this course is identity:
  the pull pipeline and integrated vectorization must authenticate as the search service, not with keys.
```

```question
prompt: The semantic ranker is on the free plan and the monthly allowance runs out. What happens to further semantic queries?
options:
  - They are billed at the standard rate
  - They fail with a billing error until the allowance resets or you switch to the standard plan
  - They silently fall back to vector search
answer: They fail with a billing error until the allowance resets or you switch to the standard plan
explanation: >-
  The free plan caps usage; it never bills. Only the standard plan bills beyond the allowance. That is why the course
  pins semanticSearch to free: a bug that loops over semantic queries fails loudly instead of spending.
```

```question
prompt: disableLocalAuth is true on the search service. A colleague pastes an admin API key into a script. What happens, and why is that the point?
answer: >-
  The request is rejected: with local authentication disabled, keys are not accepted at all, so only Entra ID tokens with role assignments work and there is no shared secret to leak.
explanation: >-
  Keyless is a property of the resource, not a coding convention. It removes key rotation, key leakage and
  all-powerful admin keys, and access becomes auditable per identity through role assignments.
```

## Hands-on

Implement in `index.ts`, offline first:

- `searchUnits(spec)`: replicas × partitions. Partitions must be 1, 2, 3, 4, 6 or 12; replicas 1–12; Basic at most 3 replicas; Free is 0 units and cannot be scaled. Throw `RangeError` otherwise.
- `serviceCost(spec, unitHourPrice)`: `{ units, hourly, thirtyDays }`, rounded to the cent. The tests use illustrative prices.
- `reviewSearchService(spec)`: one finding per broken rule: `free-tier`, `local-auth`, `identity`, `semantic-billing`, `tags` (course, owner, expiresAt) and `capacity` (more than one unit).
- `serviceUsage(http, endpoint)`: `GET /servicestats` with audience `search`; map `indexesCount`, `indexersCount`, `dataSourcesCount`, `storageSize` and `vectorIndexSize` to `{ used, quota }`; throw `service statistics failed: <status> <message>` or on a missing counter.

`azure.ts` provides the keyless HTTP transport, a fake for tests, and `live`, which is set only when `course/.azure/env.json` exists. Then read `azure/main.bicep`: your `reviewSearchService` rules are what it declares.

### Set up Azure

When your offline tests pass, follow the runbook in [Set up Azure](../../azure-setup.md): prerequisites, the six actions, typed confirmations, the cost banner, region and model checks, and what it costs. You set up once for Modules 3–6, 8 and 10, and shut down and verify whenever you stop.

## Recap and next

You know what a search unit is and that it bills by the hour, why Basic is the floor for keyless indexers, how the semantic ranker plans fail or bill, and how `main.bicep` creates everything with no keys. You can set up, check status, shut down and verify from the Actions tab. **Next:** step 3.2 (Create the Northbank index on Azure) creates the Northbank index on the live service and learns which schema changes Azure can apply in place and which need a rebuild.

## Further reading

- [Choose a pricing model and service tier](https://learn.microsoft.com/en-us/azure/search/search-sku-tier)
- [Plan and manage costs](https://learn.microsoft.com/en-us/azure/search/search-sku-manage-costs)
- [Enable or disable semantic ranker billing](https://learn.microsoft.com/en-us/azure/search/semantic-how-to-enable-disable)
- [Connect to Azure Storage using a managed identity](https://learn.microsoft.com/en-us/azure/search/search-howto-managed-identities-storage)
- [Key Phrase Extraction skill (billing note)](https://learn.microsoft.com/en-us/azure/search/cognitive-search-skill-keyphrases)
- [Get Service Statistics](https://learn.microsoft.com/en-us/rest/api/searchservice/get-service-statistics/get-service-statistics)
- [Data plane REST API versions](https://learn.microsoft.com/en-us/rest/api/searchservice/search-service-api-versions)
