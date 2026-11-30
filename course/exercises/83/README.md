# Rate limits and token budgets per user

> **Cost notice.** This step is offline: it uses deterministic fakes, makes no Azure or model calls and costs nothing.

## Concept

One script hitting the assistant in a loop can exhaust the deployment's tokens-per-minute quota for every analyst in the bank, and one user pasting 200-page prospectuses all day can double the monthly bill. Providers limit you per deployment; **you** must limit per user (or per tenant, per API key) so cost and capacity are shared fairly and abuse is contained.

Why a senior engineer cares: step 11.1 (Capacity and cost) sizes the search service from measured load. Model capacity needs the same treatment per user or tenant, or one script spends everyone's quota.

## Theory

Two complementary controls:

- **Rate limiting with a token bucket** — each user's bucket holds up to `capacity` tokens and refills continuously at `refillPerSecond`. A request spends `cost` tokens (1 per request, or more for expensive ones). Bursts up to capacity are allowed; sustained load is capped at the refill rate. A denied request gets `retryAfterMs`, which maps to HTTP 429 with a `Retry-After` header.
- **Token budgets** — a daily allowance of model tokens per user. Before calling the model, **reserve** the input tokens plus the output you will allow, and pass the granted amount as the model's maximum output tokens so the output cannot exceed it. The input side is only an estimate, so the provider's real count can be higher: `settle` records the actual usage even when it exceeds the reservation, and the next requests see a smaller (or zero) remaining budget. Alert on settled-above-reserved rather than hiding it. Afterwards **settle** with the provider's reported usage, refunding the unused part. Open reservations count against the budget, so concurrent requests cannot jointly exceed it.

`estimateTokens` (about four characters per token in English) is only for planning; real counts come from the tokenizer or the provider's `usage` field. Budget periods use the **UTC** day so they do not shift with time zones or daylight saving.

These classes keep state in memory for a single process. Across many instances the same algorithms run against a shared store such as Redis with atomic operations, or at an API gateway (Azure API Management has token-limit policies for Azure OpenAI).

**In production.** Expire reservations that are never settled (a crashed request), add per-tenant budgets above per-user ones, and alert at 80% of a budget. Compare token bucket with sliding-window limits for fairness and memory.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Enforce token limits for models](https://learn.microsoft.com/en-us/azure/foundry/control-plane/how-to-enforce-limits-models) · how-to · about 15 min · alongside this step. Token rate and quota limits per counter key in the API Management llm-token-limit policy, the gateway version of the budgets built here.
<!-- learn:end -->

## Check questions

```question
prompt: "Finance wants a hard monthly cap on model spend per business unit, and the head of trading wants their desk never throttled. How do you satisfy both?"
answer: "Use per-tenant and per-user budgets, priority tiers and reserved capacity (provisioned throughput) for the desk. Define what happens when a budget runs out: a smaller model, cached answers or a clear message. Alert before the cap is reached."
explanation: >-
  Hard caps and guaranteed service are both possible, but not from the same shared pool.
```

```question
prompt: "A token bucket has capacity 10 and refills at 1 per second. A user sends 10 requests at once, then one more. What happens to the eleventh?"
options:
  - "Allowed"
  - "Denied with retryAfterMs about 1000, which maps to 429 with Retry-After"
  - "Queued forever"
  - "Allowed at half cost"
answer: "Denied with retryAfterMs about 1000, which maps to 429 with Retry-After"
explanation: >-
  Buckets allow bursts up to capacity and cap sustained load at the refill rate.
```

```question
prompt: "Why reserve tokens before the model call and settle with the provider's usage afterwards?"
answer: "Reservation stops concurrent requests from overspending, and passing the granted amount as the maximum output tokens bounds the output. Settling records real usage, even above the reservation, and refunds what wasn't used."
explanation: >-
  Alert on settled-above-reserved; estimates are planning, not truth.
```

## Hands-on

Implement in `index.ts`:

- `estimateTokens(text)` — `ceil(length / 4)`.
- `TokenBucket.take(key, cost = 1)` → `{ allowed, remaining, retryAfterMs }` — a new key starts full; refill by `elapsedMs / 1000 × refillPerSecond`, capped at capacity; if there are at least `cost` tokens, spend them (`retryAfterMs: 0`); otherwise deny with `retryAfterMs = ceil((cost − tokens) / refillPerSecond × 1000)`. `remaining` is `floor` of the tokens left. Throw `RangeError` if `cost` is not a finite number from 1 to `capacity` (so 0, 0.5, negative and `NaN` are rejected, before the bucket changes).
- `TokenBudget.remaining(userId)` — `dailyLimit` minus settled usage minus open reservations for that user's current UTC day, never below 0.
- `TokenBudget.reserve(userId, inputTokens, requestedOutputTokens)` — grant `maxOutputTokens = min(requested, remaining − inputTokens)`; if that is below 1 return `{ ok: false, reason: "budget-exceeded", remaining }`; otherwise hold `inputTokens + maxOutputTokens` and return `{ ok: true, id: "<userId>#<n>", maxOutputTokens }`, where `n` counts reservations from 1.
- `TokenBudget.settle(id, actualTokens)` — close the reservation and add the actual usage to the day it was reserved on; throw an `Error` mentioning "unknown or already settled" otherwise.

## Recap and next

You can rate-limit per user with token buckets, enforce daily token budgets with reserve-and-settle on UTC days, and explain how the same algorithms run on a shared store or gateway. **Next:** step A2.6 (Semantic caching with invalidation and safety) caches answers without leaking them.
