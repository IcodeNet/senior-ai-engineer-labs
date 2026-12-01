# Recap: what we learned

Module 6 turns Northbank's rule, only approved and in-date content for users allowed to see it, into something the server enforces and a reviewer can verify. It also makes the service keyless and treats retrieved text as data. This recap goes through each step: the problem it solves, how the course solves it, and whether that is what you would run in production.

There is no hands-on in this step. `notes.md` is yours to fill in: for each step, write the one decision you would explain in a design review.

## What each step solved

### 6.1 · Approved-only and in-date, enforced on the server

- **The problem.** A governance filter that the client, the prompt or string concatenation is responsible for can be skipped or widened.
- **Our approach.** A server-side query builder that accepts only allow-listed structured clauses, takes the date from the server clock, puts the governance filter first, gates every request before it is sent and checks every hit that comes back.
- **In production?** Yes. This is the production pattern: no raw OData from callers, governance owned by the server, a send gate and a hit check as defence in depth. In a larger system the builder lives in one shared library or service that every caller uses, with its tests in the CI gate, rather than copied into each API.

### 6.2 · Per-user security trimming

- **The problem.** Approved content isn't automatically content this user may see: staff playbooks and product-specific answers must be trimmed per user.
- **Our approach.** A `groupIds` field with `search.in`, filled from the validated token's groups (overage resolved from Microsoft Graph, failing closed), and the native document-level permission schema with the user token in `x-ms-query-source-authorization`.
- **In production?** Both are production patterns. Security filters work with any source and any API version. Native document-level permissions (generally available in `2026-10-01` for push ACLs, ADLS Gen2, Blob container RBAC and SharePoint; Purview labels and OneLake in preview) move enforcement into the service, so prefer them when your source and parsing mode support them. Either way, refresh ACLs when permissions change, because revocation isn't instant.

### 6.3 · Keyless access and least privilege

- **The problem.** API keys are shared secrets with full data-plane access and no identity; broad roles quietly escalate.
- **Our approach.** `disableLocalAuth`, Microsoft Entra ID tokens, managed identities, the smallest built-in role per workload, and an access-plan validator; private endpoints in theory, with their cost.
- **In production?** Yes, with two additions. Assign roles from infrastructure as code and review them, scoped to the service or a single index, and use private endpoints where the network policy requires them, accepting the Private Link cost and the DNS and pipeline work. Watch for roles that can read admin keys (Owner, Contributor, Search Service Contributor) on principals that only query.

### 6.4 · Prompt injection inside retrieved text

- **The problem.** Retrieved text can contain instructions, and harmful content can arrive in a prompt or a completion.
- **Our approach.** Neutralise cheap tricks, wrap evidence in nonce-named labelled delimiters, keep tool authority on the server, and configure the deployment's content filters (severity thresholds, Prompt Shields, a blocklist), turning filter results into safe abstentions.
- **In production?** Yes. Structure and server-side tool authority are the controls that hold; heuristics and classifiers are a backstop that feeds monitoring. Run content filters at Medium or stricter, with Prompt Shields blocking, and treat filtered results and filters that didn't run as normal outcomes with a reason, never as a 500. Add red-team tests to the CI gate and review flagged content.

## Check questions

```question
prompt: "A new API team asks for permission to send their own OData filter to Northbank's search, because the query builder is too restrictive. What do you offer instead?"
answer: "A new allow-listed clause type in the shared builder (a field and operators they need), reviewed and tested; never raw OData, because expressions can't be escaped into safety and can widen the governance filter."
explanation: >-
  The builder is a product with an API. Extending its allow-list keeps governance first and the send gate meaningful.
```

```question
prompt: "Your source is SharePoint and the index uses native document-level permissions. A user loses access to a folder. When do they stop seeing its content?"
answer: "When the indexer next syncs that permission change into the index. Query-time enforcement uses the permission metadata stored in the index: incremental runs pick up detected item-level and supported folder permission changes, and other scopes or missed notifications need an explicit permissions refresh. For an urgent revocation, refresh the affected documents or remove them."
explanation: >-
  Native permissions move enforcement into the service, not the freshness problem. Plan the refresh, and test denied users as well as allowed ones.
```

```question
prompt: "Which Module 6 controls still protect Northbank if the model is fully fooled by an injected instruction?"
answer: "Everything outside the model: the server-side governance and trimming filters (the model can't widen them), least-privilege roles (the API can only query), server-side tool authority with user confirmation, and content filters on the deployment."
explanation: >-
  A design that is only safe when the model behaves isn't safe. Module 6 puts every control where the model can't reach it.
```

## Further reading

- [OData $filter syntax, including filter size limits](https://learn.microsoft.com/en-us/azure/search/search-query-odata-filter)
- [OData search.in function](https://learn.microsoft.com/en-us/azure/search/search-query-odata-search-in-function)
- [Security filters for trimming results](https://learn.microsoft.com/en-us/azure/search/search-security-trimming-for-azure-search)
- [Document-level access control overview (status per source)](https://learn.microsoft.com/en-us/azure/search/search-document-level-access-overview)
- [Query-time ACL and RBAC enforcement](https://learn.microsoft.com/en-us/azure/search/search-query-access-control-rbac-enforcement)
- [Index ACLs and RBAC scopes with the push API](https://learn.microsoft.com/en-us/azure/search/search-index-access-control-lists-and-rbac-push-api)
- [Access token claims: the groups overage claim](https://learn.microsoft.com/en-us/entra/identity-platform/access-token-claims-reference)
- [Role-based access for Azure AI Search: built-in roles](https://learn.microsoft.com/en-us/azure/search/search-security-rbac)
- [Enable or disable role-based access and API keys](https://learn.microsoft.com/en-us/azure/search/search-security-enable-roles)
- [Connect your app using identities (keyless, DefaultAzureCredential)](https://learn.microsoft.com/en-us/azure/search/search-security-rbac-client-code)
- [Configure a managed identity for outbound connections](https://learn.microsoft.com/en-us/azure/search/search-how-to-managed-identities)
- [Create a private endpoint for Azure AI Search](https://learn.microsoft.com/en-us/azure/search/service-create-private-endpoint)
- [Bicep and ARM reference: searchServices (disableLocalAuth, authOptions, publicNetworkAccess)](https://learn.microsoft.com/en-us/azure/templates/microsoft.search/searchservices)
- [Prompt Shields: user prompt attacks and document attacks](https://learn.microsoft.com/en-us/azure/ai-services/content-safety/concepts/jailbreak-detection)
- [Safety system messages, and why they are one layer](https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/system-message)
- [Default Guardrail policies for Microsoft Foundry: categories, severity levels, and the 400 or finish_reason "content_filter" result](https://learn.microsoft.com/en-us/azure/foundry/guardrails/default-safety-policies)
- [Configure guardrails (content filters) and assign them to a deployment](https://learn.microsoft.com/en-us/azure/foundry/guardrails/how-to-create-guardrails)
- [Use blocklists](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/use-blocklists)
- [Bicep reference: accounts/raiPolicies](https://learn.microsoft.com/en-us/azure/templates/microsoft.cognitiveservices/accounts/raipolicies)

**Microsoft Learn: training, credentials and guides**
- [Defend against indirect prompt injection attacks](https://learn.microsoft.com/en-us/security/zero-trust/sfi/defend-indirect-prompt-injection) (Microsoft Zero Trust guidance: the layered defences behind step 6.4)
- [Operationalize AI responsibly with Microsoft Foundry](https://learn.microsoft.com/en-us/training/paths/operationalize-ai-responsibly/) (learning path: guardrails, Content Safety and a guided risk project)
- [Implement generative AI guardrails with Azure AI Content Safety](https://learn.microsoft.com/en-us/training/modules/moderate-content-detect-harm-azure-ai-content-safety/) (module with exercises on Prompt Shields and groundedness detection through the API)

**Next:** Module 7 measures retrieval and answer quality: Precision@k, Recall@k, NDCG, groundedness and a CI quality gate.
