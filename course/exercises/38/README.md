# Keyless access and least privilege

> **Cost notice.** The live test sends three read-only `servicestats` requests to the billable search service that **Set up Azure** creates (step 3.1, Provision Azure AI Search with Bicep). Nothing is created. Private endpoints are checked as a plan and compiled as Bicep, never deployed by this course. Without Azure, the live test is skipped.

## Concept

Steps 6.1 and 6.2 decide *which documents* a query may return. This step decides *who may call the service at all*, and with what powers. The Northbank design has no secrets to leak: API keys are disabled, every caller presents a Microsoft Entra ID token, and each workload holds the smallest role that does its job:

```text
FAQ API (managed identity)
  ── Search Index Data Reader ──► query
loader / CI (managed identity)
  ── Search Index Data Contributor ──► load (+ query)
platform engineer
  ── Search Service Contributor
     ──► create indexes, indexers, skillsets
search service's own identity
  ── Storage Blob Data Reader, OpenAI User
     ──► indexers and vectorizers (outbound)
```

Why a senior engineer cares: an admin key in a config file is full read-write access to every index, with no identity attached and no way to revoke it per caller. Roles make every call attributable, revocable and scoped.

## Theory

**Two planes, separate roles.** The **control plane** manages the service resource (tier, replicas, networking, keys). The **data plane** works with content: indexes, documents and queries. The built-in roles split along that line:

| Role | Can | Can't |
|---|---|---|
| Search Index Data Reader | query indexes, retrieve from knowledge bases | load documents, change definitions, read keys |
| Search Index Data Contributor | load and query; elevated read for permission debugging | change definitions, read keys |
| Search Service Contributor | full control plane; create and manage indexes, indexers, skillsets | load or query through roles |
| Owner / Contributor | manage the service (Owner also assigns roles) | load or query through roles |
| Reader | view metrics and definitions | view keys, load, query |

Two consequences that surprise people. First, Owner, Contributor and Search Service Contributor can **retrieve admin keys**, and an admin key is full data-plane access. Granting them to an app that only queries is a quiet escalation, unless keys are disabled. Second, a Search Service Contributor who creates an index can't query it through roles without a data role as well. The course's learner gets both roles for that reason (see `azure/main.bicep`).

**Keyless means keys are refused, not just unused.** A new service accepts API keys only. Roles must be enabled ("Both" or "Role-based access control"), or every token is denied. In Bicep, `disableLocalAuth: true` makes the service refuse every data request that carries an API key. It can't be combined with `authOptions` (`aadOrApiKey`, with its `aadAuthFailureMode` of `http401WithBearerChallenge` or `http403`, or `apiKeyOnly`). That mode is "Both", which is useful during a migration but isn't keyless. Beware the mixed request: if a request carries an API key *and* a token, the service authenticates with the key. A leftover `api-key` header defeats your role design silently.

**Managed identity.** Code running in Azure authenticates as a managed identity, with no secret to store or rotate. `DefaultAzureCredential` uses it in Azure and your `az login` locally, so the same code runs in both. The search service has its own identity for **outbound** calls: indexers reading Blob storage, skills and vectorizers calling Azure OpenAI. It needs Basic tier or higher. Role assignments can take 5 to 10 minutes to apply, and up to several hours for a managed identity that was just assigned, so a deployment script must expect a short window of 403s.

**Scope.** Assign roles on the search service, not on its resource group or subscription. Data-plane roles apply to every index on the service by default, so a service that mixes tenants or sensitivity levels needs index-scoped assignments (Azure CLI, PowerShell or REST; the portal doesn't offer them) or separate services. Per-index assignments don't restrict indexers, which run with service-level credentials, and a Search Service Contributor can create an indexer that writes to any index.

**Private endpoints, as a checked plan.** A private endpoint gives the service an IP address in your virtual network. Clients reach it over Private Link, and the traffic stays on the Microsoft backbone ([Create a private endpoint for Azure AI Search](https://learn.microsoft.com/en-us/azure/search/service-create-private-endpoint)). A complete plan has these parts, and `privatePlanProblems` checks each one with a plain reason:

- **Public access off.** With `publicNetworkAccess` set to `Disabled`, the service refuses traffic from the public internet and admits only approved private endpoint connections ([PublicNetworkAccess](https://learn.microsoft.com/en-us/javascript/api/%40azure/arm-search/publicnetworkaccess)). The `2023-11-01` Bicep type that `azure/main.bicep` uses spells the values in lower case (`disabled`).
- **The inbound endpoint.** The private endpoint's target subresource is `searchService`, on Basic tier or higher (Free doesn't support private endpoints). The private DNS zone `privatelink.search.windows.net` is linked to the virtual network, so `<service>.search.windows.net` resolves to the private address.
- **Outbound calls.** The private endpoint controls inbound connections only. The service can still make outbound calls to public endpoints, so outbound access needs **shared private links**, configured separately. An indexer reading Blob storage uses `Microsoft.Storage/storageAccounts` with group ID `blob`. Skills and vectorizers calling Azure OpenAI use `Microsoft.CognitiveServices/accounts` with group ID `openai_account`. Each link creates a private endpoint connection on the target resource, and the resource owner must approve it explicitly. The link is usable once its status is `Approved` ([Make outbound connections through a shared private link](https://learn.microsoft.com/en-us/azure/search/search-indexer-howto-access-private)). Shared private links also have their own tier and workload limits, listed on that page. S3 HD (`standard3` with `hostingMode: highDensity`) and Serverless don't support them, and an indexer whose skillset uses built-in or custom skills, such as OCR, but no Azure OpenAI Embedding or Azure Vision multimodal embeddings skill, needs S1 or higher to run in the private environment.
- **Identity still applies.** Network isolation complements identity. It doesn't replace it. Keys stay disabled, the FAQ API still holds Search Index Data Reader, and the search service's identity still needs Storage Blob Data Reader on the storage account and Cognitive Services OpenAI User on the Azure OpenAI resource ([Connect to Azure AI Search using roles](https://learn.microsoft.com/en-us/azure/search/search-security-rbac), [Configure a managed identity](https://learn.microsoft.com/en-us/azure/search/search-how-to-managed-identities#assign-a-role)).

`private-endpoint.bicep` declares this plan: a virtual network, the search service, the private endpoint with its DNS zone, link and zone group, two shared private links, and the three role assignments. It compiles with `bicep build`, and the course never deploys it. **Cost:** Private Link is a separate billable service, charged per endpoint per hour plus data processed, with DNS and network infrastructure on top ([Azure Private Link pricing](https://azure.microsoft.com/pricing/details/private-link/)). It also has an operational cost, because every developer and pipeline needs a network path into the virtual network. Deploying it would need its own cost notice and the owner's approval. So this course keeps the public endpoint, so that you can run it from a laptop, and `validateAccessPlan` reports that choice as information.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Quickstart: Connect to a search service with keyless authentication](https://learn.microsoft.com/en-us/azure/search/search-get-started-rbac) · quickstart · about 15 min · alongside this step. Assigns the search roles to your own identity and troubleshoots 401 errors.
<!-- learn:end -->

## Check questions

```question
prompt: The FAQ API only runs queries. Which role does its managed identity need on the search service?
options:
  - Search Index Data Reader
  - Search Index Data Contributor
  - Search Service Contributor
  - Contributor
answer: Search Index Data Reader
explanation: >-
  It is the read-only data-plane role. Data Contributor adds loading it does not need, and Search Service Contributor
  and Contributor cannot query through roles at all, yet they can retrieve admin keys.
```

```question
prompt: Why is giving an app Contributor on the search service a privilege escalation, even if the app never manages the service?
answer: Contributor can retrieve the admin keys, and an admin key is full read-write data-plane access with no identity attached. Unless API keys are disabled, the app can effectively do anything to any index.
explanation: >-
  Least privilege looks at what a role can reach indirectly, not only at what it is meant for.
```

```question
prompt: disableLocalAuth is true, but a script still sends both an api-key header and a bearer token. What happens, and what would happen with authOptions set to aadOrApiKey instead?
answer: With disableLocalAuth true, the request that carries a key is refused. Under aadOrApiKey ("Both"), the service authenticates with the key and ignores the token, so the role design is silently bypassed.
explanation: >-
  That is why keyless means disabling keys, not just preferring tokens, and why the validator flags an api-key header
  on any request.
```

```question
prompt: Does a private endpoint with public access disabled remove the need for data-plane roles?
answer: No. It limits where requests can come from (inside the virtual network, over Private Link), not who may do what. A caller on the network still needs a role, and a private endpoint covers inbound traffic only; outbound calls need shared private links.
explanation: >-
  Network isolation and identity are separate layers. Private Link is also billed separately, per endpoint and per GB
  processed, and needs private DNS and network access for every client.
```

```question
prompt: A deployment assigns Search Index Data Reader to a new managed identity and immediately runs a smoke query, which fails with 403. Is the design wrong?
answer: Not necessarily. Role assignments take minutes to apply (5 to 10 is common), and a new managed identity's assignment can take longer. Retry with backoff for a bounded time before failing the deployment.
explanation: >-
  Do not "fix" it by granting a broader role or falling back to a key.
```

## Hands-on

Implement in `index.ts`:

- `minimalRoles(needs)`: the smallest built-in roles for `query`, `load`, `manage-objects`, `elevated-read` and `view-definitions`.
- `validateAccessPlan(plan)`: the access-plan validator. Keys left enabled, `authOptions` next to `disableLocalAuth`, outbound calls without a managed identity, missing roles, excess roles (an error when the role can read keys or assign roles), broad scopes, API keys in code and duplicate principals. A public endpoint is reported as information.
- `requestAuthProblems(headers)`: flags an API key header, a key that would win over a token, and a missing bearer token.
- `privatePlanProblems(plan)`: the private-endpoint plan validator. It checks that public access is disabled, that keys are disabled, and the tier. It also checks for a `searchService` private endpoint with `privatelink.search.windows.net` linked and attached, `blob` and `openai_account` shared private links that are approved on their targets, and the keyless roles. `NORTHBANK_PRIVATE_PLAN` mirrors `private-endpoint.bicep`, and the tests check that it passes and that the Bicep declares the same values.

`COURSE_PLAN` describes what `azure/main.bicep` grants, and the tests check that it passes. With Azure set up, the live test proves that the service accepts an Entra ID token and refuses both an API key and an anonymous request.

## Recap and next

You can map workloads to Azure AI Search roles across the control and data planes, explain why key-reading roles are an escalation, make a service keyless with `disableLocalAuth`, use managed identities, and check a private-endpoint plan (inbound endpoint, private DNS, approved shared private links and the roles that still apply) and weigh its cost. **Next:** step 6.4 (Prompt injection inside retrieved text) deals with the last untrusted input: instructions hidden in the retrieved text itself.
