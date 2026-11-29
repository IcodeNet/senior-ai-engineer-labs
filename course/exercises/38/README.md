# Keyless access and least privilege

> **Cost notice.** The live test sends three read-only `servicestats` requests to the billable search service that **Set up Azure** creates (step 3.1, Provision Azure AI Search with Bicep). Nothing is created. Private endpoints are covered in theory only and are never deployed by this course. Without Azure, the live test is skipped.

## Concept

Steps 6.1 and 6.2 decide *which documents* a query may return. This step decides *who may call the service at all*, and with what powers. The Northbank design has no secrets to leak: API keys are disabled, every caller presents a Microsoft Entra ID token, and each workload holds the smallest role that does its job:

```text
 FAQ API (managed identity) ── Search Index Data Reader ──────► query
 loader / CI (managed identity) ─ Search Index Data Contributor ► load (+ query)
 platform engineer ──────────── Search Service Contributor ─────► create indexes, indexers, skillsets
 search service's own identity ─ Storage Blob Data Reader, OpenAI User ► indexers and vectorizers (outbound)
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

**Private endpoints, in theory.** A private endpoint gives the service an IP address in your virtual network. Clients reach it over Private Link, and with `publicNetworkAccess: Disabled` the public endpoint refuses everything. It needs Basic or higher, a private DNS zone (`privatelink.search.windows.net`), and a network path for every client, including CI and your laptop. It covers **inbound** traffic only. Outbound calls to storage or Azure OpenAI need shared private links, configured separately. **Cost:** Private Link is a separate billable service, charged per endpoint per hour plus data processed, with DNS and network infrastructure on top. It also adds operational cost: every developer and pipeline needs network access. Networking complements identity rather than replacing it: a caller inside the virtual network still needs a role. This course keeps the public endpoint so that you can run it from a laptop, and the validator reports that choice as information.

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

`COURSE_PLAN` describes what `azure/main.bicep` grants, and the tests check that it passes. With Azure set up, the live test proves that the service accepts an Entra ID token and refuses both an API key and an anonymous request.

## Recap and next

You can map workloads to Azure AI Search roles across the control and data planes, explain why key-reading roles are an escalation, make a service keyless with `disableLocalAuth`, use managed identities, and weigh private endpoints and their cost. **Next:** step 6.4 (Prompt injection inside retrieved text) deals with the last untrusted input: instructions hidden in the retrieved text itself.

## Further reading

- [Role-based access for Azure AI Search: built-in roles](https://learn.microsoft.com/en-us/azure/search/search-security-rbac)
- [Enable or disable role-based access and API keys](https://learn.microsoft.com/en-us/azure/search/search-security-enable-roles)
- [Connect your app using identities (keyless, DefaultAzureCredential)](https://learn.microsoft.com/en-us/azure/search/search-security-rbac-client-code)
- [Configure a managed identity for outbound connections](https://learn.microsoft.com/en-us/azure/search/search-how-to-managed-identities)
- [Create a private endpoint for Azure AI Search](https://learn.microsoft.com/en-us/azure/search/service-create-private-endpoint)
- [Bicep and ARM reference: searchServices (disableLocalAuth, authOptions, publicNetworkAccess)](https://learn.microsoft.com/en-us/azure/templates/microsoft.search/searchservices)
