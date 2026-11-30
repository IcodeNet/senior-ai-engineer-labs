# Recap: what we learned

Module 11 runs Northbank Support as a service rather than a lab: sized from a measured workload, watched for throttling, latency and failing indexers, rebuilt without an outage, and finally torn down with evidence that nothing is left billing. This recap goes back over the three steps: the problem each one solves, how the course does it, and what an operations team adds on top.

There is no hands-on in this step. `notes.md` is yours to fill in: for each step, write the one decision you would explain in a design review.

## What each step solved

### 11.1 · Capacity and cost

- **The problem.** Capacity is the largest line on a search bill and it is fixed: a dedicated service that idles at night costs as much as one at peak, so a guess at replicas and partitions is either an outage or wasted money.
- **Our approach.** Tiers, replicas and partitions, search units as replicas × partitions billed per hour, two replicas for the read SLA and three for read-write, storage and vector quotas that can drive partitions, and a planner that turns a measured workload and fixture prices into a costed recommendation with its reasons.
- **In production?** Yes, with real measurements: load-test with production-like queries (hybrid, semantic, filters) to find queries per second per replica, and size vector partitions from the quota with compression applied, since quantization (Module 4) can save a partition. Revisit the plan when traffic or content grows, and check whether the Serverless tier, which has a read-write SLA built in and no compute charge when idle, fits the workload better. Serverless can't migrate to or from the other tiers, so choosing it means a new service and a reload, not a tier change.

### 11.2 · Monitoring and operations

- **The problem.** Throttled queries are silent to whoever runs the service and loud to customers, and an indexer can show a healthy overall status while every run fails.
- **Our approach.** Platform metrics (`SearchLatency`, `SearchQueriesPerSecond`, `ThrottledSearchQueriesPercentage`) and their limits, resource logs sent to Log Analytics and turned into a throttling rate and p95 latency with KQL, alerts that don't fire on noise, indexer run history read past `status`, and an index rebuild behind an alias with no downtime.
- **In production?** Yes. Define the diagnostic setting and alerts in infrastructure as code with the service, route alerts to the on-call rota with a runbook for each, and add the application's own signals (abstention rate by reason, answer latency, evaluation scores from Module 7) next to the service's, because a healthy service can still give bad answers. Rehearse the alias swap before you need it.

### 11.3 · Shut down, verify and capstone

- **The problem.** "I deleted it" is a claim, not evidence: an interrupted delete, a soft-deleted Azure OpenAI account or a stray tagged resource keeps billing after everyone has moved on.
- **Our approach.** Shutdown that marks "resources may exist" before it deletes the recorded group and purges soft-deleted accounts, a verify that sweeps the recorded subscription by tag and fails closed, a capstone review of every module in interview form, and a completion checker that treats "done" as evidence.
- **In production?** Yes, the discipline is the same for every environment you tear down at work: delete from infrastructure as code, then verify by tag and subscription, and purge soft-deleted resources where the service keeps them. Automate the verify for short-lived environments, report leftovers to the owner, and keep the evidence with the change record.

## Check questions

```question
prompt: "Northbank's peak load test shows throttling above 120 queries a second on 2 replicas × 1 partition, and the business wants 200 at peak with a read SLA. What do you recommend, and what don't you change?"
answer: "Add replicas: about 4 replicas × 1 partition, confirmed by a load test, since replicas add query throughput and keep the read SLA (2 or more). Don't add partitions for throughput unless storage or the vector quota needs them, because each partition multiplies every replica's cost."
explanation: >-
  Replicas scale queries and availability; partitions scale storage and indexing. Search units = replicas × partitions, so the wrong lever doubles the bill.
```

```question
prompt: "The indexer that refreshes Northbank content shows `status: running`, yet new FAQ answers haven't appeared for two days. What do you check, and what alert would have caught it?"
answer: "The execution history: `lastResult` and recent runs for failures, errors per document and warnings, not the overall status, which describes the indexer rather than its runs. An alert on failed indexer runs, or on the age of the newest indexed document, would have caught it."
explanation: >-
  "Running" means the indexer exists and is scheduled. Freshness is a property of successful runs.
```

```question
prompt: "You need to change the analyzer on the `chunk` field in production. How do you do it with no downtime, and what does Module 11 give you to check the result?"
answer: "Build `northbank-v3` with the new schema, load it, run the Module 7 quality gate against it, then swap the alias the application uses from v2 to v3, and keep v2 until the metrics and the abstention rate look normal. Roll back by swapping the alias back."
explanation: >-
  An alias turns a rebuild into a deployment with a rollback. Monitoring and the quality gate decide when the old index can go.
```

## Further reading

- [Service limits (tiers, partitions, vector quotas, indexes)](https://learn.microsoft.com/en-us/azure/search/search-limits-quotas-capacity)
- [Estimate and manage capacity](https://learn.microsoft.com/en-us/azure/search/search-capacity-planning)
- [Choose a pricing model and tier](https://learn.microsoft.com/en-us/azure/search/search-sku-tier)
- [Reliability and the SLA](https://learn.microsoft.com/en-us/azure/reliability/reliability-foundry-iq)
- [Monitoring data reference (metrics and log schema)](https://learn.microsoft.com/en-us/azure/search/monitor-azure-cognitive-search-data-reference)
- [Configure diagnostic logging](https://learn.microsoft.com/en-us/azure/search/search-monitor-enable-logging)
- [Monitor indexer status and results](https://learn.microsoft.com/en-us/azure/search/search-monitor-indexers)
- [Create an index alias](https://learn.microsoft.com/en-us/azure/search/search-how-to-alias)
- [Delete an Azure resource group](https://learn.microsoft.com/en-us/azure/azure-resource-manager/management/delete-resource-group)
- [Recover or purge deleted Foundry resources](https://learn.microsoft.com/en-us/azure/ai-services/recover-purge-resources)
- [Create and manage budgets (alerts, not caps)](https://learn.microsoft.com/en-us/azure/cost-management-billing/costs/tutorial-acm-create-budgets)


**Microsoft Learn: training, credentials and guides**
- [Develop AI agents on Azure](https://learn.microsoft.com/en-us/training/paths/develop-ai-agents-azure/) (learning path, ten modules: Foundry agents, tools, MCP, Foundry IQ, workflows and multi-agent orchestration, ahead of the advanced modules)
- [AI workloads on Azure](https://learn.microsoft.com/en-us/azure/well-architected/ai/get-started) (Well-Architected: design areas for operating an AI workload)

**Next:** the advanced modules, starting with A1 at step A1.1 (Tool schemas and argument validation), take agents, production AI and architecture drills further.
