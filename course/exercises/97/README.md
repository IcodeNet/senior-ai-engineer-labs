# Recap: what we learned

Advanced A3 turns everything Northbank Support does into the arguments a senior engineer makes in a design review or an interview: how much capacity and money it needs, how fast it can be, which retrieval design and which model, what it promises users, how it fails, and whether a design is safe to build. Each step is a drill with numbers you can defend. This recap goes back over the eight drills: the question each one answers, how the course answers it, and what changes when the numbers are real.

There is no hands-on in this step. `notes.md` is yours to fill in: for each step, write the one decision you would explain in a design review.

## What each step solved

### A3.1 · Capacity and token-throughput estimation

- **The problem.** A RAG prompt is mostly retrieved context, so a model sized from the question length runs out of tokens per minute at the first busy hour.
- **Our approach.** Tokens per request from the prompt, retrieved chunks and answer; peak tokens per minute and requests per minute from the traffic shape; concurrency from latency; deployments with headroom; and the levers in order of impact (fewer or smaller chunks, prompt caching for the fixed system prompt, a smaller model for easy queries, answer caching).
- **In production?** Yes, then check it against the platform's rules: Azure OpenAI quota is per subscription, region and model, the TPM you assign becomes a deployment's limit, RPM comes with it in a fixed ratio per model (6 RPM per 1,000 TPM for older chat models), and RPM is enforced over short windows, so bursts get 429s below the per-minute figure. For steady high load, size provisioned throughput from the same call shape with the Foundry capacity calculator.

### A3.2 · Latency budgets and P95 composition

- **The problem.** Percentiles don't add, so a design that gives each stage a p95 and sums them misses its end-to-end target, and a slow stage with no budget takes the whole answer down with it.
- **Our approach.** Per-stage budgets for retrieval, reranking and generation, enforced with timeouts; end-to-end p95 from composed distributions rather than summed percentiles; and fallbacks (skip reranking when retrieval is slow, return fewer chunks, use a smaller model) that keep the target when a stage runs late.
- **In production?** Yes. Measure stage latencies in traces (A2.7) under production load, recompute the composition when a stage changes, and alert on the end-to-end p95 rather than on each stage alone. Streaming progress (Module 9) improves perceived latency, but the budget is for the checked answer.

### A3.3 · Cost models: RAG vs fine-tuning vs long context

- **The problem.** RAG, fine-tuning and long context look cheap or expensive depending on which costs you leave out, and a choice made on the token price alone can be wrong by an order of magnitude.
- **Our approach.** Fixed-plus-variable cost models for each design, with the hidden costs included (retraining when documents change, evaluation runs per retrain, index rebuilds, cache hit-rate assumptions for long context), the break-even volume, and the assumptions that move the answer most.
- **In production?** Yes, with live prices for your region and agreement rather than list prices (Module 0 reads them from the Retail Prices API), and with governance in the model: fine-tuning on Northbank's content can't apply per-user trimming or retire an answer the day compliance withdraws it, so RAG stays the default for governed content whatever the break-even says.

### A3.4 · Retrieval design

- **The problem.** "Use vector search" isn't a design: different query types need different retrieval, and trimming, fusion and reranking each have costs and limits that a requirement may or may not justify.
- **Our approach.** A retrieval design derived from requirements: hybrid BM25 and vectors fused with RRF (k = 60), semantic reranking of the top 50, security trimming, and routing by query type, each choice validated per query type on the labelled set.
- **In production?** Yes, this is how Northbank's retrieval was built (Modules 1 to 7), and the same reasoning applies to a new corpus. Before you build your own orchestration, check whether Foundry IQ agentic retrieval (Module 10) covers the requirement, and keep the Module 7 gate as the arbiter whichever you choose.

### A3.5 · SLOs and error budgets for AI features

- **The problem.** "Available" isn't enough for an AI feature: a service can answer quickly and still be wrong, and without a quality objective agreed in advance every bad week becomes an argument.
- **Our approach.** Availability, latency and quality SLIs; quality measured on sampled traffic with calibrated judges; error budgets from the objectives; and burn-rate alerts with a policy agreed beforehand for what happens when the budget is spent.
- **In production?** Yes. Calibrate the judge against human labels and recheck it whenever the judge model changes, report the quality SLI with its confidence interval, and write down who can pause releases when the budget burns. Keep the objectives inside what the platform promises: the search service's SLA, for example, needs two replicas for reads and three for read-write.

### A3.6 · Failure-mode and effects analysis for an AI pipeline

- **The problem.** A list of controls doesn't show that the list is complete, or which failure deserves the next week of work.
- **Our approach.** An FMEA for the pipeline: failure modes per stage with effects, severity, occurrence and detection ratings, a priority from severity × occurrence × detection, with severity overriding the product, occurrence and detection controls planned for the worst, and the analysis revisited when the pipeline changes.
- **In production?** Yes. Keep the FMEA in the repository next to the design, link each control to its test (the governance filter tests, the injection cases, the shutdown verify), and review it after every incident and every new feature. Rate honestly: a detection control nobody has tested is a hope, not a 2.

### A3.7 · Model and vendor selection

- **The problem.** Model choices made from a leaderboard or a demo ignore Northbank's non-negotiables (residency, content filtering, data use) and its own questions, and leave no record of why.
- **Our approach.** Non-negotiables as gates, then an auditable weighted scorecard measured on Northbank's labelled set, a sensitivity test of the weights, a model per role in the flow against quality, latency and cost thresholds, a check that an embedding model fits the index's dimensions, and build-or-buy framed with an exit plan.
- **In production?** Yes. Re-run the scorecard when a model version is retired or a new one appears, keep the evaluation set and harness so that a swap is a measured change, and plan embedding changes as a re-index into a new vector field or index behind an alias, since vectors from different models can't be mixed.

### A3.8 · Design review

- **The problem.** A design that reads well can still miss a trust boundary, an approval, a residency rule or a cost control, and finding that in production is the expensive way.
- **Our approach.** A structured review of a full design: data classification, trust boundaries, authorization and approvals, residency, auditability, cost controls and residual risk, with each finding tied to a control from the course.
- **In production?** Yes, as a standing practice: review every significant design before build and again before launch, with security, data protection and operations in the room, record the residual risks someone has accepted, and keep the review with the FMEA so the two stay consistent.

## Check questions

```question
prompt: "Northbank expects 30 answers a second at peak, each with about 6,000 prompt tokens of retrieved context and 300 answer tokens. What is the first number you work out, and what is the cheapest lever if it doesn't fit the quota?"
answer: "Peak tokens per minute: 30 × 60 × 6,300 ≈ 11.3 million TPM, and the matching RPM (1,800) against the deployment's ratio. The cheapest lever is the retrieved context: fewer or shorter chunks cut most of the tokens, measured against the Module 7 gate so recall doesn't drop."
explanation: >-
  In RAG the context dominates the token count, so capacity and cost both start with what retrieval puts in the prompt.
```

```question
prompt: "A stakeholder proposes fine-tuning a model on Northbank's FAQ \"so we don't need search any more\". Which A3 drills do you use to answer, and what is the deciding point?"
answer: "The cost model (A3.3) with hidden costs included, the retrieval design (A3.4), and the design review (A3.8). The deciding point is governance: a fine-tuned model can't trim per user, cite a source or stop using an answer the day it is withdrawn, which Northbank's rule requires, so fine-tuning can at most change style on top of RAG."
explanation: >-
  Cost break-evens matter only among designs that meet the non-negotiables.
```

```question
prompt: "The quality SLI has used 80% of its monthly error budget in ten days. What happens next, and what makes that answer uncontroversial?"
answer: "The error-budget policy agreed in advance applies: releases that touch prompts, retrieval or models pause, and the team works on the FMEA's highest-priority failure modes until the burn rate is back within budget. It is uncontroversial because the objectives, the policy and the owner were written down before the bad week."
explanation: >-
  An error budget turns a quality argument into a pre-agreed decision.
```

## Further reading

- [Foundry Models sold by Azure: embeddings](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/models-sold-directly-by-azure#embeddings)
- [Azure OpenAI Embedding skill: supported dimensions](https://learn.microsoft.com/en-us/azure/search/cognitive-search-skill-azure-openai-embedding)
- [Embedding model migration best practices](https://learn.microsoft.com/en-us/azure/search/vector-search-how-to-migrate-embedding-models)
- [Provisioned throughput: sizing from call shape](https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/provisioned-throughput)
- [Hybrid search ranking with RRF](https://learn.microsoft.com/en-us/azure/search/hybrid-search-ranking)
- [Estimate and manage capacity](https://learn.microsoft.com/en-us/azure/search/search-capacity-planning)
- [Plan and manage costs of a search service](https://learn.microsoft.com/en-us/azure/search/search-sku-manage-costs)

**Microsoft Learn: training, credentials and guides**
- [Get started with AI architecture design](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/ai-get-started) (Azure Architecture Center: AI services, a baseline Foundry chat architecture and the reference architectures to review a design against)

That completes Advanced A3 and the course's advanced modules.
