# Recap: what we learned

Advanced A2 takes Northbank's search, answer API and agent into production, where most of the risk sits around the model rather than in it: tenants that must never see each other's content, personal data that must stay out of prompts and logs, attackers testing every input, a model endpoint that fails and throttles, users who share one quota, caches and traces that can quietly undo the governance of Module 6, and releases that can hurt everyone at once. This recap goes back over the eight steps: the problem each one solves, how the course does it, and what you use in production.

There is no hands-on in this step. `notes.md` is yours to fill in: for each step, write the one decision you would explain in a design review.

## What each step solved

### A2.1 · Tenant isolation and document ACLs

- **The problem.** In a multi-tenant service one missing clause shows a bank's content to another tenant, and a filter that the caller can widen, or values that aren't escaped, turns trimming into a suggestion.
- **Our approach.** Tenant, document ACL and clearance rules enforced deny-by-default twice: in the search filter, built with escaped OData values, and again in code on every hit, so a bug in either layer alone doesn't leak.
- **In production?** Yes, keep both layers. Choose the isolation model per tenant from risk and scale (an index per tenant, a service per tenant, or a shared index with filters), remembering that filters and permission checks don't change BM25 statistics, so a tenant whose statistics must be its own needs its own index. Use native document-level permissions (Module 6) where your source supports them, and test denied users as well as allowed ones.

### A2.2 · PII detection and redaction

- **The problem.** Customer data in a question reaches the model, then every log, trace and cache on the way, and the first leak is usually in telemetry, not in the answer.
- **Our approach.** PII detected with patterns, context windows and checksums (Luhn for card numbers, mod-97 for IBANs), overlapping matches resolved, and values replaced with reversible typed placeholders, with the limits of pattern matching stated honestly.
- **In production?** Combine your deterministic patterns with a service such as Azure Language PII detection, which returns typed entities with offsets and confidence and supports redaction policies, and measure both on labelled data from your own traffic. Keep the placeholder map in the request's memory or an encrypted store with a short lifetime, and redact before anything is logged, cached or traced.

### A2.3 · Prompt-injection defences and a red-team harness

- **The problem.** Prompt injection can't be filtered out completely, so a single defence, or a defence nobody measures, gives a false sense of safety.
- **Our approach.** Layered defences: screening of inputs and retrieved text, separation of instructions from data, output checks, and least privilege on tools, plus a red-team suite that reports an attack success rate in CI and says where each heuristic stops.
- **In production?** Yes. Add Prompt Shields for user prompts and documents as a classifier layer, keep the structural controls from Module 6 and A1 as the ones that hold, and fail the build on a rising attack success rate. Grow the red-team set from incidents and external testing, and review it like code.

### A2.4 · Resilience: timeouts, retries, circuit breaker, fallback

- **The problem.** The model endpoint is usually the least reliable dependency: it times out, throttles with 429 and a `Retry-After` that can be very long, and naive retries turn a slowdown into an outage.
- **Our approach.** Timeouts with abort on every call, jittered retries for transient errors only, a circuit breaker on dependency failures, and an honest degraded fallback (the search results with sources, or "I don't know") instead of an invented answer.
- **In production?** Yes, and much of it can live in the gateway: API Management backends support load balancing across deployments and a circuit breaker that honours `Retry-After`, which matters because Azure OpenAI's 429 can ask you to wait a long time. Keep the application's own timeouts and fallback, because the gateway can't decide what an honest degraded answer looks like.

### A2.5 · Rate limits and token budgets per user

- **The problem.** Model capacity is shared, so one user's script can spend everyone's tokens per minute and the month's budget before anyone notices.
- **Our approach.** Per-user token buckets for rate, daily token budgets that reserve an estimate before the call and settle the actual usage after it, on UTC days, with the same algorithms described for a shared store or a gateway.
- **In production?** Use the gateway for enforcement across instances: API Management's `llm-token-limit` policy limits tokens per minute and token quotas per hour, day, week, month or year for any counter key, such as a user or tenant claim, and quota periods start on UTC boundaries. Counters aren't aggregated across gateways or regions, so size limits per region, and keep per-user budgets in the application where they need business rules.

### A2.6 · Semantic caching with invalidation and safety

- **The problem.** A cache sits after governance and trimming, so a hit can serve one user's answer to another, serve an answer from a document that has since been withdrawn, or match a different question that happens to look similar.
- **Our approach.** A semantic cache with a security-scoped key, re-authorization of every hit, a similarity threshold tuned on labelled pairs, invalidation by document version, and a list of things never stored (answers that depend on the user, such as their own limits or accounts, and answers without sources).
- **In production?** Yes. API Management's semantic cache policies can do the lookup and store, but partition entries with `vary-by` on the tenant or user scope and tune the score threshold, since a similarity hit can be wrong, outdated or unsafe for the current request. Keep re-authorization and version invalidation in the application, which knows the governance rules the gateway doesn't.

### A2.7 · Observability: traces, token attributes and safe logs

- **The problem.** An AI request crosses retrieval, the model and tools, and without traces nobody can say why an answer was slow, expensive or wrong; with careless traces, the telemetry becomes the leak that redaction prevents.
- **Our approach.** OpenTelemetry spans with GenAI attributes (`gen_ai.request.model`, input and output token counts) across retrieval and model calls, exported without content through an allow-list, tail sampling that keeps every error, every slow trace and every trace whose online grounding or safety signal failed, and logs through an allow-list with HMAC-pseudonymised ids and masking.
- **In production?** Yes. Use `@opentelemetry/api` with the Azure Monitor distro and run the tail-sampling rules in a Collector. Keep content recording off, as the Azure SDKs do by default, because anyone with Log Analytics Reader on the workspace can read traces; turn it on only for a scoped investigation with an approval and a retention limit. Emit token and cost metrics per tenant, which aren't sampled, and let Foundry's continuous evaluation judge a sample of production traces.

### A2.8 · Release safety: canary, shadow and rollback

- **The problem.** The Module 7 gate can be wrong, and a change that passes it can still hurt every user at once if it ships to everyone.
- **Our approach.** Shadow comparisons on real traffic, sticky and salted canaries, and rollback decided by guardrail metrics that need enough traffic to judge, except for safety violations, where one is enough.
- **In production?** Yes. Run canaries through the deployment platform (gateway weights or deployment slots for the API, an index alias for search, a separate model deployment for a new model version), keep the previous version warm for a fast rollback, and write the rollback criteria down before the release, not during it.

## Check questions

```question
prompt: "A tenant reports seeing another tenant's FAQ answer. The search filter and the per-hit check both look correct. Where else in A2 can the leak be, and how do you confirm it?"
answer: "The semantic cache (A2.6): a key that isn't scoped to the tenant or user, or a hit that isn't re-authorised, serves one tenant's cached answer to another. Check the cache key and the re-authorization on hits, and the traces (A2.7) for the request, which should show a cache hit rather than a search."
explanation: >-
  Caches and telemetry sit after governance. Every layer added after the filter can undo it unless it carries the same scope.
```

```question
prompt: "During a regional slowdown, the model endpoint returns 429 with a long `Retry-After`. Which A2 controls act, in what order, and what does the user see?"
answer: "The per-user limits (A2.5) keep one client from making it worse; retries (A2.4) don't retry past the budget or ignore `Retry-After`; the circuit breaker opens after repeated failures and stops calls; and the fallback returns sources or \"I don't know\" rather than an error page or an invented answer."
explanation: >-
  Resilience is a chain: limit demand, retry within reason, stop calling, degrade honestly.
```

```question
prompt: "A new prompt version passes the Module 7 gate. Plan its release using A2, and say what triggers an immediate rollback."
answer: "Shadow it first to compare answers and costs on real traffic, then canary it to a small, sticky, salted share of users with guardrails on groundedness, abstention rate, latency and cost, widening only when there is enough traffic to judge. Any safety violation (a PII leak, a cross-tenant answer, an injection that succeeds) rolls back at once, whatever the traffic."
explanation: >-
  The gate decides whether a change may ship; release safety limits how many users it can hurt if the gate was wrong.
```

## Further reading

- [Document-level access control (tenants, ACLs, native permissions)](https://learn.microsoft.com/en-us/azure/search/search-document-level-access-overview)
- [Prompt Shields: user prompt attacks and document attacks](https://learn.microsoft.com/en-us/azure/ai-services/content-safety/concepts/jailbreak-detection)
- [AI gateway in API Management: token limits, semantic caching, load balancing, circuit breaker](https://learn.microsoft.com/en-us/azure/api-management/genai-gateway-capabilities)
- [Limit LLM token usage (llm-token-limit policy)](https://learn.microsoft.com/en-us/azure/api-management/llm-token-limit-policy)
- [Get cached responses of LLM requests (llm-semantic-cache-lookup policy, vary-by)](https://learn.microsoft.com/en-us/azure/api-management/llm-semantic-cache-lookup-policy)
- [Circuit Breaker pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/circuit-breaker)
- [Best practices for transient fault handling](https://learn.microsoft.com/en-us/azure/architecture/best-practices/transient-faults)
- [Observability in generative AI](https://learn.microsoft.com/en-us/azure/foundry/concepts/observability)
- [Set up tracing in Microsoft Foundry](https://learn.microsoft.com/en-us/azure/foundry/observability/how-to/trace-agent-setup)
- [Add client-side tracing to Foundry agents](https://learn.microsoft.com/en-us/azure/foundry/observability/how-to/trace-agent-client-side)
- [Sampling in Application Insights with OpenTelemetry](https://learn.microsoft.com/en-us/azure/azure-monitor/app/opentelemetry-sampling)
- [Set up continuous and scheduled evaluation](https://learn.microsoft.com/en-us/azure/foundry/observability/how-to/continuous-scheduled-evaluation)

**Microsoft Learn: training, credentials and guides**
- [Operationalize AI responsibly with Microsoft Foundry](https://learn.microsoft.com/en-us/training/paths/operationalize-ai-responsibly/) (learning path, three modules: guardrails in Foundry, guardrails with Azure AI Content Safety, and a guided project that measures and mitigates risks)

**Next:** Advanced A3 turns these systems into architecture and interview drills.
