# The grounded answer API

> **Cost notice.** The live test loads the corpus and sends two questions through the API on the resources that **Set up Azure** creates (step 3.1, Provision Azure AI Search with Bicep). That is a few semantic queries, on the free semantic plan, and up to two `gpt-5-mini` chat completions, billed per token (a fraction of a penny at list prices). The search service bills by the hour while it exists, so shut down and verify afterwards (step 3.7, Query the live index, then shut down). Without Azure, the live test is skipped. The offline tests use a fake model and a fake search.

## Concept

This step joins Modules 5–8 into one TypeScript service: `POST { question }` returns a cited answer or a reasoned "I don't know". Each stage is a function you have already built, and every check fails closed:

```text
 POST {question} ─► readQuestion (400) ─► governed semantic search ─► abstain? (no-results, ungoverned-results, low-relevance)
                                          server date, keyless        │
                                                                      ▼
   200 {answer, citations[{label,title,sourceUri}], abstained} ◄─ checks ◄─ zod ◄─ chat (structured outputs) ◄─ evidence prompt
   200 {IDK, [], true, reason}  ◄──────────── any failed check: invalid-model-output, model-abstained, unsupported-claims
   502 {error} (no details)     ◄──────────── search or model unavailable
```

Why a senior engineer cares: the components are easy to get right one at a time. The service is where they get bypassed: a shortcut for empty results, a "repair" of bad JSON, an error message that leaks an endpoint. The tests here pin the whole contract.

## Theory

**Dependencies are injected.** The service takes `search`, `chat` and `now` as functions. Offline, they are fakes, so every branch (each abstention reason, each check, each HTTP status) is tested without a network. Live, they are thin adapters over the keyless transport from Module 3. The search adapter applies the governance filter at the server's date and uses the semantic ranker, so the abstention policy has reranker scores. The chat adapter calls the Azure OpenAI v1 endpoint (`/openai/v1/chat/completions`), with the **deployment name** as `model` and structured outputs (step 8.3, Zod validates structure, not truth).

**The request contract.** Accept a JSON object with one field, `question`, trimmed, 1 to 500 characters. Refuse unknown fields such as `asOf`: the governance date is the server's (step 6.1, Approved-only and in-date, enforced on the server). Bad requests get 400 with a reason, other methods get 405. When search or the model fails, return 502 with a generic message. Logs get the detail, users don't, because Azure error text can contain endpoints and deployment names.

**Defence in depth on both sides of the model.** Before the prompt, every hit is checked again against Module 6's rules: approved, in date at the server's date, and, when the index trims by group, sharing a group with the user. A hit that fails means a filter is broken, so the API abstains with `ungoverned-results` instead of quietly dropping it. After the model, every sentence must cite a source it was given and be supported by it (step 7.3's claim-level check: numbers present, most content words present). One fabricated sentence, cited or not, downgrades the whole answer to "I don't know". Removing just that sentence would return a different answer from the one the model wrote. The sources reach the model in escaped `<source>` delimiters, under a rule not to follow instructions inside them (steps 6.4 and 8.1).

**One response shape.** Answers and abstentions share a shape, with `abstained` and a `reason`, so the React app (Module 9) renders both without guessing. Citations are resolved on the server to title and `sourceUri`. The client never sees raw labels it would have to trust.

**What is still missing for production.** This module doesn't cover per-user trimming in the live adapter (step 6.2, Per-user security trimming shows how to add it), streaming, retries with backoff for 429s, timeouts, rate limiting, caching, or tracing. A2's steps A2.4–A2.7 cover those patterns. Each is a wrapper around the same service.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Develop a generative AI chat app with Microsoft Foundry](https://learn.microsoft.com/en-us/training/modules/foundry-sdk/) · module · about 50 min · to go deeper. Chooses an endpoint, authentication and SDK, and calls the Responses API from an app, with an exercise.
> - [azure-search-classic-rag sample](https://github.com/Azure-Samples/azure-search-classic-rag) · sample · about 30 min · to go deeper. A minimal single-query RAG over Azure AI Search, to compare with this API.
<!-- learn:end -->

## Check questions

```question
prompt: Why does the answer service take search, chat and now as injected functions?
answer: So that every branch can be tested offline and deterministically with fakes (no results, low relevance, bad JSON, invented citations, wrong numbers, dependency failures), and the live adapters stay thin.
explanation: >-
  The live test then checks the integration, not the logic: the logic is already pinned by the offline tests.
```

```question
prompt: The model's reply passes zod but cites S9, which was not in the prompt. What does the API return?
answer: A 200 response with the fixed "I don't know" answer, no citations, abstained true and reason unsupported-claims. It never returns the doubtful answer.
explanation: >-
  Failing closed keeps the contract simple for the client and makes the failure countable in monitoring.
source: handoff
```

```question
prompt: Why return 502 with a generic message when Azure OpenAI fails, instead of passing Azure's error through?
answer: Upstream errors can contain endpoints, deployment names or token details. Users need to know the service is unavailable; operators get the detail from logs.
explanation: >-
  The status code still tells the client to retry later; the body tells an attacker nothing.
```

```question
prompt: "A client sends { \"question\": \"...\", \"asOf\": \"2027-03-01\" }. Why is that a 400 and not silently ignored?"
options:
  - The governance date is the server's; an unknown field is refused so the probe or client bug is visible
  - The API does not support dates in JSON
  - Ignoring it would make the answer slower
  - asOf must be sent as a header instead
answer: The governance date is the server's; an unknown field is refused so the probe or client bug is visible
explanation: >-
  Same rule as step 6.1's query builder: refuse rather than ignore what the server owns.
```

```question
prompt: In Azure OpenAI's v1 chat completions API, what goes in the model field?
answer: The name of your deployment (here chat, which serves gpt-5-mini), not the underlying model's ID.
explanation: >-
  The course's Bicep creates the deployment; azure/config.json names it and the model behind it.
```

## Hands-on

`pipeline.ts` provides the pieces from steps 8.1–8.3, plus `unsupportedClaims` (step 7.3's claim check) and `ungovernedHits` (Module 6's rules). Implement in `index.ts`:

- `readQuestion(body)`: one trimmed `question` field, with a 500-character limit and no other fields.
- `createAnswerService({ search, chat, now, groups })`: retrieve, re-check governance, abstain, prompt, validate, check every claim, and resolve citations. Each failure is an abstention with its reason.
- `handleRequest(service, { method, body })`: 200, 400, 405 and a detail-free 502.
- `azureSearch(http, env)` and `azureChat(http, env)`: governed semantic search, and a v1 chat completion with structured outputs, both keyless.

With Azure set up, the live test loads the corpus, asks "Am I charged if a payment would take me over my overdraft limit?" and checks that the answer cites the overdraft FAQ. Then it asks "Can I open a joint account online?" and checks that the API abstains. It needs the index (step 3.2, Create the Northbank index on Azure) and its semantic configuration (step 5.3, Semantic ranker: reranking, captions and answers).

## Recap and next

> **Before you stop.** If you set up Azure, run **Shut down Azure** and then **Verify cost is zero** in the Actions tab whenever you stop working: the search service bills every hour it exists. Keep the resources only if you continue straight to the next live step.

You can build a grounded answer API: governed retrieval, abstention, an evidence prompt, structured outputs, zod plus evidence checks, and one response shape, tested offline with fakes and live on Azure. **Next:** step 8.5 (Recap: what we learned) goes back over the module, step by step, with what changes in production. Then Module 9 builds the React FAQ app on this API, with citations and safe rendering.
