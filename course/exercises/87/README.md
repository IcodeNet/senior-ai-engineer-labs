# Capacity and token-throughput estimation

> **Cost notice.** This step is offline: it uses deterministic fakes, makes no Azure or model calls and costs nothing.

## Concept

"How many model deployments do we need?" is the first question in almost every AI system-design interview, and the first line of a real capacity plan. Model endpoints are rate-limited in **tokens per minute (TPM)** and **requests per minute (RPM)**, so capacity is a token problem, not just a request problem: a RAG prompt with five retrieved chunks is mostly context.

Why a senior engineer cares: step 11.1 (Capacity and cost) sizes the search service from QPS, storage and the SLA. The model side needs the same arithmetic in tokens per minute, because a RAG prompt is mostly retrieved context.

## Theory

The back-of-the-envelope method:

1. **Tokens per request** = system prompt + query + `chunks × tokensPerChunk` (input) + output.
2. **Average RPS** = daily requests / 86,400; **peak RPS** = average × peak-to-average ratio. Size for the peak.
3. **Peak TPM** = peak requests per minute × tokens per request.
4. **Deployments** = the larger of `ceil(peakTPM / (TPM × utilisation))` and `ceil(peakRPM / (RPM × utilisation))`. Whichever is larger is the **binding constraint**. Plan for headroom (utilisation below 1) because quotas are enforced in short windows and traffic is bursty.
5. **Concurrency** by Little's law: in-flight requests = arrival rate × time in system. It sizes connection pools, worker counts and provisioned throughput.

Limits in the tests are placeholders. Real quotas depend on model, region, deployment type and your agreement; some providers also count the requested `max_tokens` against TPM, so an oversized `max_tokens` wastes quota even when answers are short.

**In production.** Add per-region failover (N+1 capacity), split traffic between a small and a large model, and compare pay-as-you-go against provisioned throughput at your peak and your average.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Manage Azure OpenAI in Microsoft Foundry Models quota](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/quota) · doc · about 20 min · alongside this step. How TPM quota becomes a deployment's limit, the RPM that comes with it, and how RPM is enforced over short windows.
<!-- learn:end -->

## Check questions

```question
prompt: "A RAG assistant must serve 2 million questions a day with a 3× peak hour. Each answer retrieves eight 400-token chunks and writes about 300 tokens. How do you estimate the model capacity, and what do you change first if it is too expensive?"
answer: "State the assumptions, then compute tokens per request (about 3.5k in, 0.3k out), average and peak RPS (about 23 and 70) and peak TPM. Divide by per-deployment TPM and RPM with headroom, and name the binding constraint. Cut retrieved context first: rerank and keep fewer chunks."
explanation: >-
  The outline after these questions lists the points a strong answer covers.
```

```question
prompt: "Peak is 70 requests per second and each takes 2 seconds. How many requests are in flight, by Little's law?"
options:
  - "35"
  - "70"
  - "140"
  - "280"
answer: "140"
explanation: >-
  Concurrency = arrival rate × time in system. It sizes connection pools and provisioned throughput.
```

```question
prompt: "Why does input usually dominate the token cost of a RAG answer?"
answer: "Every request carries the system prompt and several retrieved chunks, thousands of tokens, while the answer is a few hundred. Fewer or smaller chunks after reranking cut cost more than a shorter answer does."
explanation: >-
  Prompt caching for the fixed system prompt is the next lever.
```

## Model answer outline

- State assumptions aloud: prompt and chunk sizes, output length, peak ratio, latency, utilisation target.
- Compute tokens per request (~3.5k input, 0.3k output), average and peak RPS (~23 → ~70), peak TPM, then divide by per-deployment TPM and RPM with headroom; name the binding constraint.
- Use Little's law for concurrency (peak RPS × latency) to size pools and provisioned throughput units.
- Levers, in order of cost/quality impact: fewer or smaller chunks (rerank then keep top 3), prompt caching for the fixed system prompt, a smaller model for easy queries (routing), answer caching for repeated questions, tighter `max_tokens`.
- Risks: input-dominated cost hides in context; peak is set by business events; quotas are per region, so plan failover capacity too.

## Hands-on

Implement in `index.ts`:

- `tokensPerRequest(profile)` → `{ input, output, total }`; throw `RangeError` for negative or non-integer token fields or chunk counts.
- `estimateCapacity(profile, load, limits)` → `{ inputTokensPerRequest, outputTokensPerRequest, averageRps, peakRps, peakTokensPerMinute, peakRequestsPerMinute, concurrentRequests, deploymentsNeeded, bindingConstraint }`.
  - `deploymentsNeeded` is at least 1; `bindingConstraint` is `"tokens"` when the token limit needs at least as many deployments as the request limit, otherwise `"requests"`.
  - `concurrentRequests` = `ceil(peakRps × meanLatencyMs / 1000)`.
  - Use the provided `ceilSafe` so floating-point dust does not add a deployment.
  - Throw `RangeError` when `peakToAverage < 1`, limits are not positive, or `targetUtilisation` is outside `(0, 1]`.

## Recap and next

You can turn a workload into tokens per request, peak TPM and RPM, concurrency and deployments with headroom, and name the cheapest levers. **Next:** step A3.2 (Latency budgets and P95 composition) composes latency budgets from stage percentiles.
