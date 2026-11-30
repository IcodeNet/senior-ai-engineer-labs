# SLOs and error budgets for AI features

> **Cost notice.** This step is offline: it uses deterministic fakes, makes no Azure or model calls and costs nothing.

## Concept

An AI feature can be "up" and still useless: it answers fast, with confident, ungrounded text. So an AI service needs the classic **availability** and **latency** SLOs *and* a **quality SLO** measured on a sample of traffic (groundedness, citation validity, judge pass rate — Module 7).

Why a senior engineer cares: step 11.2 (Monitoring and operations) alerts on throttling and p95 latency for the search service. An AI feature also needs a quality SLI, measured on samples with calibrated judges (Module 7), with an error-budget policy agreed in advance.

## Theory

- An SLO is `good events / eligible events ≥ target` over a window. Define *eligible* carefully: latency is measured on served requests (failures already count against availability); quality on evaluated requests only.
- The **error budget** is the bad events you may have: `(1 − target) × eligible`. `budgetRemaining = 1 − bad / allowedBad`; below 0 the SLO is breached, near 0 it is at risk and the team slows down risky changes.
- A quality SLO from a small sample is noise: 90 passes out of 100 has a 95% confidence interval of roughly ±6 percentage points. Require a **minimum sample** and report `insufficient-data` rather than a false green or red.
- **Burn rate** = `badFraction / (1 − target)`; a burn rate of 1 spends the budget exactly over the window. Page on **multi-window** burn (a short and a long window both above a threshold) so you catch fast burns without paging on blips. The common 14.4 comes from the Google SRE workbook: burning **2% of a 30-day budget in 1 hour** means `0.02 × 720 h / 1 h = 14.4`. Pair a 1-hour long window with a 5-minute short window for paging, and add a slower tier (for example 6× over 6 hours with a 30-minute short window, 5% of the budget) that opens a ticket instead of paging.
- A 100% target leaves no budget and forbids change; reject it.

**In production.** Add a refusal-rate SLI, per-tenant SLOs for a multi-tenant service, and an error-budget policy check that blocks a deployment (Module 7) when the quality budget is exhausted.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Architecture strategies for defining reliability targets](https://learn.microsoft.com/en-us/azure/well-architected/reliability/metrics) · guide · about 25 min · alongside this step. SLOs, SLIs and composite targets from the Well-Architected Framework, including correctness targets beside availability.
<!-- learn:end -->

## Check questions

```question
prompt: "Leadership wants an SLO for the new AI assistant. Which SLOs do you define, how do you measure answer quality in production, and what happens when the quality budget runs out?"
answer: "Define availability, latency (or time to first token) and a quality SLI from stratified, judge- or rule-evaluated samples with calibrated judges. Track refusals separately. When the budget is exhausted, freeze prompt and model changes, prioritise fixes and roll back, as agreed in advance. Alert on multi-window burn rate."
explanation: >-
  The outline after these questions lists the points a strong answer covers.
```

```question
prompt: "A 99.5% availability SLO over 30 days allows how much bad time, roughly?"
options:
  - "About 22 minutes"
  - "About 3.6 hours"
  - "About 36 hours"
  - "About 7 hours"
answer: "About 3.6 hours"
explanation: >-
  0.5% of 720 hours is 3.6 hours. That error budget is what releases and incidents spend.
```

```question
prompt: "Why track the abstention or refusal rate separately from the quality pass rate?"
answer: "An assistant can pass quality checks by refusing everything: safe, but useless. A visible refusal rate catches that, and an SLO on quality alone would reward it."
explanation: >-
  Abstention is correct when evidence is missing; measure whether it happens for the right questions.
```

## Model answer outline

- Three SLIs: availability (non-error answers / requests), latency (served requests under the threshold, or time-to-first-token), quality (sampled, judge- or rule-evaluated pass rate, with human-calibrated judges).
- Targets from user need and current baseline, over a 28- or 30-day window; publish eligible-event definitions.
- Quality measurement: stratified sampling, minimum sample sizes, judge calibration (Module 7), separate refusal/abstention rate so "safe but useless" is visible.
- Error-budget policy agreed in advance: budget exhausted → freeze prompt/model changes, prioritise fixes, roll back the last change; at-risk → extra review.
- Alerting by multi-window burn rate, not by single bad answers; dashboards per stage for diagnosis.

## Hands-on

Implement in `index.ts`:

- `evaluateSlo(events, slo, atRiskBelow = 0.25)` → `{ name, good, total, bad, compliance, allowedBad, budgetRemaining, status }`:
  - availability: every event, good when `ok`;
  - latency: `ok` events only, good when `latencyMs <= thresholdMs`;
  - quality: `ok` events with a `quality` result, good when `"pass"`;
  - `allowedBad = (1 − target) × total`, `budgetRemaining = 1 − bad / allowedBad` (1 when `allowedBad` is 0), `compliance = good / total` or `null` with no events;
  - status: `insufficient-data` when `total` is 0 or a quality SLO has fewer than `minSamples`; else `breached` when `bad > allowedBad`; else `at-risk` when `budgetRemaining < atRiskBelow`; else `ok`;
  - throw `RangeError` unless `0 < target < 1`.
- `burnRate({ bad, total }, target)` — 0 for an empty window.
- `shouldPage({ short, long }, target, threshold = 14.4)` — true only when both windows' burn rates are at least the threshold.

## Recap and next

You can define availability, latency and quality SLIs, measure quality with sampled and calibrated judges, compute error budgets and act on burn rate. **Next:** step A3.6 (Failure-mode and effects analysis for an AI pipeline) risk-assesses the pipeline with an FMEA.
