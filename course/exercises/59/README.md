# Foundry IQ knowledge bases and agentic retrieval

> **Cost notice.** The offline tests cost nothing. The live test runs only when `.azure/env.json` exists (after **Set up Azure**). It creates a knowledge source and a model-free knowledge base on the course's search service, makes one retrieve call, and deletes both. Retrieval uses the semantic ranker, which runs on the service's free plan: a monthly allowance, after which requests fail instead of billing. The search service itself bills by the hour until you shut down and verify (step 11.3, Shut down, verify and capstone). The agent tests build the Foundry requests offline. Their optional live test runs only if you also set `FOUNDRY_PROJECT_ENDPOINT`, `FOUNDRY_KB_CONNECTION` and `FOUNDRY_MODEL` for a Foundry project you created yourself, because the course's Bicep doesn't create one. It creates the agent and deletes it without invoking it, so no model tokens are billed. Asking the agent questions bills the model's tokens, and the semantic ranker's allowance, per question. The SDK adapter's tests are offline. Nothing in this step calls a live Foundry project through the SDK: that would need the same Foundry project and model tokens, so it would be paid and gated in the same way.

## Concept

Step 10.2 (Azure AI Search as an MCP tool) built retrieval as an MCP tool by hand. **Foundry IQ** (Azure AI Search) offers a managed version. A **knowledge source** points at searchable content, such as the Northbank index. A **knowledge base** combines one or more sources and runs **agentic retrieval**: optional query planning, parallel subqueries, semantic ranking and either extractive grounding data or a synthesized answer. Each knowledge base is also an MCP server with one tool, `knowledge_base_retrieve`.

```text
knowledge base "northbank-kb"
(effort: minimal · output: extractiveData
 · no model)
  │
  ├─► knowledge source "northbank-ks"
  │     └─► index northbank-faq-v1
  │         (semantic config, readable citation fields)
  │
  ├── POST /knowledgebases('northbank-kb')/retrieve
  │     ?api-version=2026-10-01
  │     intents · filterAddOn (governance,
  │     server clock) · limits
  │     headers: Authorization (service) ·
  │     x-ms-query-source-authorization (the user)
  │
  └── MCP: /knowledgebases/northbank-kb/mcp
        ?api-version=2026-04-01
        (tool: knowledge_base_retrieve)
        → response (grounding chunks) · references
          · activity
            ▲
Foundry project
  ── connection "northbank-kb-mcp"
     (RemoteTool, preview · project managed identity)
  │
  └── POST {project}/agents/northbank-faq/versions
        ?api-version=v1
        prompt agent · one mcp tool ·
        allowed_tools [knowledge_base_retrieve]
        headers: x-ms-query-source-authorization
          = {{search_auth_token}}
          (required structured input)
      POST {project}/openai/v1/responses ·
        agent_reference ·
        structured_inputs { search_auth_token }
```

Why a senior engineer cares: a managed retrieval layer removes orchestration code, but it doesn't remove your responsibilities. Governance, per-user permissions and treating results as data still have to be wired in correctly.

## Theory

Checked on Microsoft Learn on 2026-11-29. Features marked *(preview)* are under the preview terms and can change.

**Knowledge sources** are reusable, top-level objects. A search index source names the index, a semantic configuration and `sourceDataFields`, the fields that citations carry. List readable fields only, never vectors.

**Knowledge bases** list their sources by name only. Stored source settings belong on the source, and per-request options belong on the retrieve call. Two settings shape behaviour:
- **Retrieval reasoning effort.** `minimal` skips model-based planning, searches every candidate source and needs no model. It accepts `intents` and rejects `messages`. `low` runs one pass of model planning and source selection. `medium` adds deeper retrieval and decides whether a follow-up iteration is needed. Both need a model on the knowledge base. *(preview)* `auto` exists only in preview API versions.
- **Output mode.** `extractiveData` returns the most relevant chunks as a JSON-encoded string for your own model to ground on. `answerSynthesis` returns a model-written answer with `[ref_id:n]` citations, and it needs a model. For an agent that reasons over evidence, Microsoft's tutorial uses extractive output and minimal effort.

**The retrieve action** (stable `2026-10-01`) takes the query, the effort, the output mode and limits. `maxRuntimeInSeconds` is 10–600, `maxOutputSizeInTokens` is at least 5,000, and `maxOutputDocuments` is 1–200. It also takes `knowledgeSourceParams` per source. `filterAddOn` is combined with any stored base filter using AND, so it can only narrow. That is where the server puts the Northbank governance filter, built from its own clock. A `200` is complete. A `206` is partial, and the `activity` array records which source failed. A `502` means every retrieval failed, or a `failOnError` source failed. A document too large for the token budget can be dropped with only a warning, so chunk large documents.

**Per-user permissions.** The service call is authorized with the application's identity (Search Index Data Reader). The end user's delegated token for `https://search.azure.com/.default` travels separately in `x-ms-query-source-authorization`, so permission-enabled sources return only what that user may see. Permission filtering is generally available in `2026-10-01` for SharePoint ACLs, ADLS Gen2 ACLs and RBAC, Blob container RBAC and push ACL ingestion; Microsoft Purview sensitivity labels are *(preview)*. Microsoft Learn's pages describe what happens to a permission-enabled source without the header in different ways, so don't depend on the default. The application refuses to retrieve from a protected source without the user's token.

**The MCP endpoint.** Every knowledge base exposes `/knowledgebases/<name>/mcp?api-version=…` with the `knowledge_base_retrieve` tool. On the stable `2026-04-01` API it always runs minimal, extractive retrieval and returns grounding data. *(preview)* `2026-11-01-preview` can return synthesized answers and expose named retrieval tools. In an agent's tool definition, allow only that tool, and pass the user's token per request, for example as a `{{search_auth_token}}` placeholder that the caller fills. Microsoft warns that MCP integrations need vetting, approval mechanisms and monitoring. Results are still data: the extractive string can contain instructions, and step 6.4's rules apply to it.

**A Foundry agent over the knowledge base.** Foundry Agent Service can call the knowledge base itself. Three requests set it up:

1. **A project connection.** An Azure Resource Manager `PUT` on the project creates a `RemoteTool` connection *(preview)* whose `target` is the knowledge base's MCP endpoint. It uses `authType: ProjectManagedIdentity` and `audience: https://search.azure.com/`, so the agent reaches Search as the project's managed identity, which needs **Search Index Data Reader**.
2. **The agent.** `POST {project endpoint}/agents/{name}/versions?api-version=v1` creates a version, and the first version creates the agent. The body holds a prompt definition: `model`, `instructions` and `tools`. The one tool is `type: mcp` with `server_url`, `project_connection_id`, `require_approval` and `allowed_tools: ["knowledge_base_retrieve"]`, the only tool Foundry supports for knowledge bases. Instructions that require the tool, demand citations and allow "I don't know" raise the tool invocation rate. The project endpoint is `https://<resource>.services.ai.azure.com/api/projects/<project>`, and calls to it use a token for `https://ai.azure.com/.default`.
3. **A question.** `POST {project endpoint}/openai/v1/responses` with `agent_reference` and a `conversation` id.

The user's token still has to reach the knowledge base. When the caller is the user, Agent Service can set `x-ms-query-source-authorization` from that user's context. When the application calls on the user's behalf, the tool's header is a placeholder such as `{{search_auth_token}}`, declared as a required **structured input**, and each request supplies the user's token in `structured_inputs`. Without the token, Learn's retrieve page ("Enforce permissions at query time") says a search index with native permission filtering keeps only public `all` grants: it doesn't return unfiltered results. The user sees only public content, and their own documents are silently missing, which looks like a retrieval bug rather than an error. The Foundry IQ connection pages word this differently and say permission-enabled sources return results unfiltered, so the application doesn't depend on either: it refuses to ask without the token. Learn's structured-inputs page warns that logs or traces can capture structured input values, and recommends against passing credentials that way. Treat the token as sensitive in your traces, keep its lifetime short, and prefer the service setting it from the user's context, or OAuth identity passthrough, where that fits.

**The Foundry SDK.** The same requests can go through the Foundry SDK. For JavaScript that's `@azure/ai-projects`, which needs Node.js 22 or later ([Microsoft Foundry SDKs and endpoints](https://learn.microsoft.com/en-us/azure/foundry/how-to/develop/sdk-overview?pivots=programming-language-javascript)). It gives you two clients on one project endpoint:

- **The project client** (`AIProjectClient`) handles Foundry-native operations. `project.agents.createVersion(name, definition)` creates an agent version, and `project.connections` enumerates the Azure resources connected to the project. In this step, "connectors" means those project connections, such as the `RemoteTool` connection to the knowledge base.
- **The OpenAI-compatible client** (`project.getOpenAIClient()`) handles OpenAI-style operations. Its `responses.create` runs the agent through the project endpoint's `/openai` route.

The library uses version `v1` of the Foundry data-plane REST APIs ([Azure AI Projects client library for JavaScript](https://learn.microsoft.com/en-us/javascript/api/overview/azure/ai-projects-readme?view=azure-node-latest)). So the SDK sends the same calls this step builds: `POST {project}/agents/{name}/versions?api-version=v1` and `POST {project}/openai/v1/responses`.

Learn's TypeScript samples pass `agent_reference` and `structured_inputs` in `responses.create`'s second argument, as `{ body: { … } }` ([Use structured inputs with MCP servers](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/structured-inputs?pivots=typescript)). The project client merges that into the request body.

`sdkAgentClient` is an optional adapter behind the same `AgentClient` interface as `restAgentClient`. The REST adapter stays the default, because the raw requests are what this step teaches. The SDK adapter:

- builds its bodies with `createAgentRequest` and `agentResponseRequest`, and puts `agent_reference` and `structured_inputs` in the body directly, so it sends the same JSON body: the same fields and values, though the SDK's serializer can order the agent definition's keys differently;
- authenticates with the injected credential's bearer token, never a key;
- turns retries off, as on the REST path;
- reads the result from the response bytes it received, with the same readers as the REST adapter, so both judge the same response: only a 200 succeeds, and an agent version needs its `definition`;
- maps every SDK error to the same fail-closed result. An HTTP status on the error (`statusCode` on Azure core's `RestError`, `status` on the OpenAI client's `APIError`) maps through `failureForStatus`; a failed credential, a failed transport and a malformed body map to their own results. It never throws.

Both of its clients send through one `fetch`, which the tests inject, so no test reaches Azure.

**Failure modes.** Watch for vectors listed as citation fields, a planning effort with no model configured, an agent tool with an empty or wide `allowed_tools`, a user token stored in the agent definition instead of a placeholder, governance left to the agent's prompt instead of `filterAddOn`, a missing user token on a protected source, a `206` treated as a complete answer, and a synthesized answer accepted without checking its citations.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Build knowledge-enhanced AI agents with Foundry IQ](https://learn.microsoft.com/en-us/training/modules/introduction-foundry-iq/) · module · about 60 min · alongside this step. Knowledge bases as a shared retrieval layer for agents, their data sources and cited answers, with an exercise.
> - [Tutorial: Build an end-to-end agentic retrieval solution using Foundry IQ (Azure AI Search)](https://learn.microsoft.com/en-us/azure/search/agentic-retrieval-how-to-create-pipeline) · tutorial · about 60 min · alongside this step. The same chain as this step, from knowledge base to MCP project connection to agent, including the per-request user token.
> - [Quickstart: Agentic retrieval](https://learn.microsoft.com/en-us/azure/search/search-get-started-agentic-retrieval) · quickstart · about 30 min · before this step. Knowledge sources and knowledge bases on their own, in JavaScript or TypeScript, before an agent is involved.
<!-- learn:end -->

## Check questions

```question
prompt: Which combination needs no model on the knowledge base?
options:
  - low effort with extractiveData
  - minimal effort with extractiveData
  - minimal effort with answerSynthesis
  - medium effort with answerSynthesis
answer: minimal effort with extractiveData
explanation: >-
  Minimal skips model planning and extractive output returns chunks, so no model is involved. Planning (low, medium)
  and answer synthesis each need one.
```

```question
prompt: Where does the Northbank governance filter go on a retrieve call, and why there?
answer: In knowledgeSourceParams.filterAddOn, built on the server from its own clock. It is combined with any stored base filter using AND, so it can only narrow results, and the agent never writes it.
explanation: >-
  Governance stays a server-side property, exactly as in Module 6, even when retrieval is managed.
source: handoff
```

```question
prompt: What is x-ms-query-source-authorization for, and what does the application do when it's missing for a protected source?
answer: It carries the end user's delegated token, so permission-enabled sources return only what that user may see. The service's own token authorizes the call itself. Without the user's token, the application refuses to retrieve instead of relying on a default.
explanation: >-
  Two identities, two headers: the application is allowed to call; the user decides what is visible.
source: handoff
```

```question
prompt: A retrieve call returns 206. What do you do with the result?
answer: Treat it as partial. Use the successful results if the product allows it, record which source failed from the activity array, and don't present the answer as complete.
explanation: >-
  Set failOnError on a source that must succeed; then its failure turns the response into a 502 instead.
```

```question
prompt: You create the Northbank agent with the knowledge base as its MCP tool. Which two settings keep it least-privileged and per-user?
answer: >-
  allowed_tools set to exactly ["knowledge_base_retrieve"], and the x-ms-query-source-authorization header as a
  {{search_auth_token}} placeholder from a required structured input, so each request carries the signed-in user's
  token instead of a token stored in the definition.
explanation: >-
  The first stops the agent calling anything else the endpoint exposes. The second makes permission-enabled sources
  filter for the user; without it a search index keeps only public grants, so the user's own documents are silently missing. Approval settings, monitoring and the
  data-not-instructions rule still apply.
```

## Hands-on

`northbank.ts` holds the schema and the governance filter, and `azure.ts` is the live-step helper. Implement in `index.ts`:

- `knowledgeSource(name, index, semanticConfiguration, fields)`: a search index source that refuses vector fields in citations.
- `knowledgeBase(name, sources, options)`: name-only membership; a model required for planning or synthesis; preview-only effort refused.
- `retrieveRequest(kb, input, now)`: the stable retrieve call, with intents for minimal and messages otherwise, bounded limits, governance in `filterAddOn`, and the user's token in its own header. Refuse a protected source without it.
- `mcpTool(endpoint, kb)`: the MCP tool entry, with only `knowledge_base_retrieve` allowed and the user's token as a per-request placeholder, on the stable API.
- `parseRetrieve(status, body)`: extractive chunks and references as data; `206` as partial with the activity's warnings; failures and malformed output as errors.

For the agent (`agent.test.ts`):

- `projectConnectionRequest(projectResourceId, name, mcpUrl, managementToken)`: the RemoteTool project connection *(preview)*.
- `createAgentRequest(projectEndpoint, options)`: the agent version, with one MCP tool, `allowed_tools: ["knowledge_base_retrieve"]` and the user-token header as a required structured input.
- `agentDefinitionProblems(body)`: extra tools, wide or empty `allowed_tools`, a missing connection or server, and a missing, stored or undeclared user token.
- `agentResponseRequest(projectEndpoint, input)`: a question through the Responses endpoint that carries the user's token, refused without it.

For the client adapters (`sdk.test.ts`):

- `failureForStatus(status)`, `readAgentVersion(body)`, `readAnswer(body)` and `foundryToken(credential)`: the shared mapping. `readAnswer` reads only the `output_text` parts of the output messages, not the SDK's `output_text` helper.
- `restAgentClient(projectEndpoint, { credential, fetch })`: `createAgent` and `ask` over the REST requests, built from one snapshot of the input's own fields, so a getter that changes between reads can't make it throw. Only a 200 succeeds. Invalid input sends nothing; no token gives `unauthorized`; a failed transport gives `transport-error`; an error status gives `failureForStatus`; a body that doesn't read gives `malformed-response`. Never throw.
- `sdkAgentClient(projectEndpoint, { credential, fetch })`: the same results through `@azure/ai-projects`, with the project client's `httpClient` and the OpenAI client's `fetch` both sending through the injected `fetch`.

The tests assert the exact requests the SDK sends: the method, path, `api-version`, a bearer-only `authorization` header and the REST body. They check that each SDK error maps to the REST adapter's result, and that both adapters give identical results and send identical requests for the same fixtures. The global `fetch` throws during these tests, so a request that bypassed the injected transport would fail.


The **live test** (skipped without `.azure/env.json`) needs the Northbank index with its semantic configuration and documents: run the live tests of steps 3.2, 5.3 and 6.1 first. It creates `northbank-ks` and `northbank-kb`, retrieves a query aimed at draft and future content, checks that no ungoverned source is cited, and deletes both objects, even if an assertion fails. Then shut down and verify (step 11.3, Shut down, verify and capstone).

## Recap and next

> **Before you stop.** If you set up Azure, run **Shut down Azure** and then **Verify cost is zero** in the Actions tab whenever you stop working: the search service bills every hour it exists. Keep the resources only if you continue straight to the next live step.

You can describe knowledge sources and knowledge bases, choose reasoning effort and output mode, build a governed retrieve call with per-user authorization, configure the `knowledge_base_retrieve` MCP tool with least privilege, create a Foundry agent with that tool through the project endpoint with the user's token per request, send the same requests through the Foundry SDK behind one client interface, and read partial results honestly. **Next:** step 10.4 (Conversation memory and threads) gives the agent memory: per-user threads, a budgeted history window and summary, follow-up questions rewritten for retrieval, and memory text that can't call tools.
