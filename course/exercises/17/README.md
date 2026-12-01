# Provision Azure AI Search with Bicep

> **Cost notice.** From this step the course can create real, billable Azure resources. Nothing is created until you run **Set up Azure** and type `create`. Azure AI Search Basic is billed for every hour it exists; Azure OpenAI is billed per token; Blob storage is billed per GB and per operation. While anything may exist, a red cost banner shows on every lesson. Shut down with **Shut down Azure**, then **Verify cost is zero** (step 3.7, Query the live index, then shut down). Without Azure, the live tests are skipped and the offline tests still check your code.

## Concept

Module 2 designed the Northbank index on your machine. Module 3 makes it real: a search service in Azure, the index on it, documents loaded two ways (push and pull), and queries against it. This step is about the service itself: what you are renting, what it costs per hour, and how one Bicep file creates it with no keys anywhere.

```text
azure/main.bicep
  │
  ▼
one resource group,
tagged course=senior-ai-engineer-labs
├─ Azure AI Search: Basic, 1 search unit,
│  system-assigned identity, keys off
├─ Azure OpenAI (S0): "embed" and "chat"
│  deployments, keys off
├─ Storage account (StorageV2, LRS):
│  container "northbank-faq", shared keys off
└─ role assignments:
   you → search, OpenAI, blobs
   search identity → blobs (read), OpenAI (use)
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

**A Foundry project in Bicep.** `azure/main.bicep` has no Foundry resources. Step 10.3 (Foundry IQ knowledge bases and agentic retrieval) builds its agent on a project you create yourself. `foundry-project.bicep` in this step declares that project's infrastructure, so you can review it the same way. A Foundry project is a child resource of a Foundry resource ([Quickstart: Deploy a Microsoft Foundry resource by using a Bicep file](https://learn.microsoft.com/en-us/azure/foundry/how-to/create-resource-template)):

- **The Foundry resource** is `Microsoft.CognitiveServices/accounts@2025-06-01`, with kind `AIServices` and sku `S0` ([Create a project for Microsoft Foundry](https://learn.microsoft.com/en-us/azure/foundry/how-to/create-projects)).
  - `allowProjectManagement: true` lets it hold projects, and it can't be changed after the resource is created.
  - It needs a managed identity, because project creation fails without one.
  - `customSubDomainName` is the subdomain that token-based authentication uses ([accounts template reference](https://learn.microsoft.com/en-us/azure/templates/microsoft.cognitiveservices/2025-06-01/accounts?pivots=deployment-language-bicep)).
  - `disableLocalAuth: true` refuses API keys, as on the search service.
- **The project** is `Microsoft.CognitiveServices/accounts/projects@2025-06-01`, with a system-assigned identity ([projects template reference](https://learn.microsoft.com/en-us/azure/templates/microsoft.cognitiveservices/accounts/projects?pivots=deployment-language-bicep)).
- **The knowledge-base connection** is `Microsoft.CognitiveServices/accounts/projects/connections@2025-10-01-preview`, the API version of Learn's example ([Connect a Foundry IQ knowledge base to Foundry Agent Service](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/foundry-iq-connect)).
  - It is a `RemoteTool` connection *(preview)* with `authType: ProjectManagedIdentity` and `audience: https://search.azure.com/`.
  - Its `target` is the knowledge base's MCP endpoint, `https://<service>.search.windows.net/knowledgebases/<knowledge base>/mcp?api-version=2026-11-01-preview`. It stores no credentials, because the agent reaches Foundry IQ as the project's managed identity.
  - The connections template reference for this API version doesn't list `ProjectManagedIdentity` ([connections template reference](https://learn.microsoft.com/en-us/azure/templates/microsoft.cognitiveservices/2025-10-01-preview/accounts/projects/connections?pivots=deployment-language-bicep)). So the file switches off Bicep's type check (BCP036) for that one line, with a comment that says why.
- **Two role assignments**, and no others:
  - The project identity gets **Search Index Data Reader** (`1407120a-92aa-4202-b7e9-c0e197c71c8f`) on the search service, the role Learn's connection page requires for retrieval ([Connect to Foundry IQ using roles](https://learn.microsoft.com/en-us/azure/search/search-security-rbac)).
  - The person who builds the agent gets **Foundry User** (`53ca6127-db72-4b80-b1b0-d745d6d5456d`) on the Foundry resource. It is the least-privilege role for building and testing agents ([Role-based access control for Microsoft Foundry](https://learn.microsoft.com/en-us/azure/foundry/concepts/rbac-foundry), [AI + machine learning built-in roles](https://learn.microsoft.com/en-us/azure/role-based-access-control/built-in-roles/ai-machine-learning)).

The agent itself isn't in the Bicep file. Learn's walkthrough creates the agent version through the project endpoint once the connection exists, and step 10.3 builds that request.

`foundryPlanProblems` reviews the same plan before anything is deployed, in the style of step 6.3's private-endpoint validator. Every rule is an exact match rather than a list of bad values:

- An unknown field is a finding, as is a misspelt one.
- Any `authType` other than `ProjectManagedIdentity` is a finding.
- A `credentials` field is a finding, even an empty one.
- A connection URL with an extra query parameter, a port, user information or a different host is a finding.
- Any role beyond the two above is a finding.

The validator reads only the plan's own properties, checks every type, and never throws.

**What stays outside this course.** The file is compiled with `bicep build` in CI and is never deployed. A deployment creates billable Azure resources, which needs the course's cost notice and the owner's approval. Step 10.3 already works with a project you create and pay for yourself, so the course doesn't create a second one. CI compiles the file without Azure credentials, so a compile proves the syntax and the types the Bicep CLI knows. It doesn't prove that a deployment succeeds in your subscription: region, quota and the preview connection type are checked only when you deploy.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Quickstart: Connect to a search service with keyless authentication](https://learn.microsoft.com/en-us/azure/search/search-get-started-rbac) · quickstart · about 15 min · alongside this step. Sets up the same Entra roles the course template assigns, with troubleshooting for 401 errors.
> - [Azure Verified Module for Search Service (Bicep)](https://github.com/Azure/bicep-registry-modules/tree/main/avm/res/search/search-service) · sample · about 15 min · to go deeper. A maintained Bicep module for the same resource, to compare with the course template.
<!-- learn:end -->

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
- `foundryPlanProblems(plan)`: the Foundry project plan validator, with rules `wrong-kind`, `wrong-sku`, `no-project-management`, `no-account-identity`, `no-custom-subdomain`, `keys-enabled`, `invalid-name`, `no-project-identity`, `no-kb-connection`, `unexpected-connection`, `wrong-auth-type`, `stored-credential`, `wrong-audience`, `wrong-target`, `duplicate-connection`, `missing-role`, `excess-role`, `duplicate-role`, `unknown-field` and `invalid-plan`. `NORTHBANK_FOUNDRY_PLAN` mirrors `foundry-project.bicep`. The tests in `foundry.test.ts` check that the plan passes, that the Bicep declares the same values, and that hostile input gives findings instead of exceptions.

`azure.ts` provides the keyless HTTP transport, a fake for tests, and `live`, which is set only when `course/.azure/env.json` exists. Then read `azure/main.bicep`: your `reviewSearchService` rules are what it declares.

### Set up Azure

When your offline tests pass, follow the runbook in [Set up Azure](../../azure-setup.md): prerequisites, the six actions, typed confirmations, the cost banner, region and model checks, and what it costs. You set up once for Modules 3–6, 8 and 10, and shut down and verify whenever you stop.

## Recap and next

You know what a search unit is and that it bills by the hour, why Basic is the floor for keyless indexers, how the semantic ranker plans fail or bill, and how `main.bicep` creates everything with no keys. You can also review a Foundry resource, project and knowledge-base connection in Bicep, with no keys and only two roles, before anything is deployed. You can set up, check status, shut down and verify from the Actions tab. **Next:** step 3.2 (Create the Northbank index on Azure) creates the Northbank index on the live service and learns which schema changes Azure can apply in place and which need a rebuild.
