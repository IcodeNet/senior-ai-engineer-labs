# Monitoring and operations

> **Cost notice.** This step is offline: it parses synthetic log records and costs nothing. In Azure, a diagnostic setting that sends logs to a Log Analytics workspace bills for the data ingested and retained; the course doesn't create one.

## Concept

Capacity planning (step 11.1, Capacity and cost) is a forecast. Monitoring tells you whether the forecast holds: whether queries are being dropped, whether latency is drifting, whether the indexer that keeps Northbank fresh is actually succeeding, and whether you can rebuild the index without an outage.

```text
 search service ──► platform metrics (1-minute grain, 30 days)  ──► metric alerts: latency, throttled %
       │              SearchLatency · SearchQueriesPerSecond · ThrottledSearchQueriesPercentage
       │
       └─ diagnostic setting ──► resource logs (OperationLogs) ──► Log Analytics (KQL) or Blob storage
                                   one record per operation: Query.Search, durationMS, resultSignature
 indexers ──► Get Indexer Status: status, lastResult, executionHistory (up to 50 runs)
 app ──► alias "northbank" ──► northbank-v2   (swap to northbank-v3 without changing the app)
```

Why a senior engineer cares: throttled queries are silent to the person running the service and loud to customers. An indexer can report `running` while every run fails. Operations is where these gaps get caught.

## Theory

**Metrics come free.** The service emits **Search latency**, **Search queries per second** and **Throttled search queries percentage** at a one-minute grain, kept for 30 days. Latency's Average aggregation is the mean of the sampled queries in a minute, so it hides the tail. Look at the Maximum, or compute percentiles from logs.

**Logs need a diagnostic setting.** Resource logs (category `OperationLogs`) are written only when you add a diagnostic setting with a destination: a Log Analytics workspace for KQL, Blob storage for archive, or Event Hubs for streaming. In Log Analytics they land in the `AzureDiagnostics` table. Each record carries `OperationName` (for example `Query.Search`), `ResultType`, `resultSignature` (the HTTP status), `DurationMs`, and search-specific `Query_s`, `IndexName_s` and `Documents_d`. Logged query strings can contain what users typed, so treat the workspace as sensitive data with its own access and retention. A KQL starting point for latency and throttling:

```kusto
AzureDiagnostics
| where OperationName == "Query.Search"
| summarize queries = count(), throttled = countif(resultSignature_d == 503),
            p95 = percentile(DurationMs, 95) by bin(TimeGenerated, 5m)
| extend throttledPct = 100.0 * throttled / queries
```

**Throttling.** When memory, CPU and disk IO consumed across the service pass a threshold, the service drops requests. A client sees HTTP 503 or a "too many requests" message. Some throttling is normal, and it rises while indexing runs on the same nodes or while a replica is out of rotation. Sustained throttling means the service needs more replicas, less load, or indexing moved to quiet hours. Clients retry with exponential backoff and jitter, never in a tight loop.

**Alerts.** The common rules are a metric alert on search latency and one on the throttled percentage, with an action group to notify someone. Choose thresholds from your baseline and SLO, not defaults, and require a minimum sample: a minute with three queries says nothing. A window with too little data is reported as such, never as healthy.

**Indexer health.** Get Indexer Status (`GET /indexers('name')/search.status?api-version=2026-10-01`) returns an overall `status` and per-run results. Overall `running` means the indexer is set up and able to run. It doesn't mean runs succeed, so read `lastResult` and `executionHistory`. A run reports `success`, `inProgress`, `transientFailure` or `persistentFailure`, and a reset adds a `reset` entry. After repeated transient failures a scheduled indexer backs off. A persistent failure stops scheduled runs until you fix the cause and reset the indexer. A `success` run can still have failed items: each one has a document key and a message.

**Index aliases for zero-downtime rebuilds.** Some schema changes need a new index (step 3.2, Create the Northbank index on Azure). An alias is a second name for one index, and the app queries `/indexes/northbank/docs/search` through it. To rebuild, create `northbank-v3`, load it and check its count and a few governed queries, then `PUT /aliases/northbank` with `"indexes": ["northbank-v3"]`. The update can take up to 10 seconds to propagate, so wait before you delete `northbank-v2`. Deleting an index that an alias still maps to fails with 400. An alias can't be an indexer's `targetIndexName`, so the indexer always writes to a concrete index name. Old versions count against the tier's index limit until you delete them.

**Failure modes.** Watch for alerts on averages that miss the tail, latency percentiles that include instant 503s (which makes a throttled service look fast), dashboards that read "running" as healthy, and a swap to an index that is still loading.

## Check questions

```question
prompt: Your average search latency is flat at 40 ms, but customers report slow answers. Which measure do you look at, and where?
options:
  - The Average aggregation of Search latency again, over a longer window
  - A high percentile (p95 or p99) of DurationMs from resource logs, or the Maximum aggregation of the metric
  - Search queries per second
  - The indexer's execution history
answer: A high percentile (p95 or p99) of DurationMs from resource logs, or the Maximum aggregation of the metric
explanation: >-
  An average hides the tail. Percentiles need per-request durations, which come from resource logs once a diagnostic
  setting sends them to Log Analytics.
```

```question
prompt: Why compute p95 latency over successful queries only?
answer: Throttled requests are rejected almost instantly. Including them lowers the percentile, so a service under pressure looks faster exactly when it is failing. Report the throttling rate separately.
explanation: >-
  Two signals that move together under load (more throttling, higher latency) must not cancel each other out.
```

```question
prompt: Get Indexer Status reports status "running". Is the Northbank indexer healthy?
answer: Not necessarily. Overall running means it is set up and able to run. lastResult and executionHistory show each run, which can be transientFailure repeatedly, or success with failed items.
explanation: >-
  Alert on run outcomes and failed items, not on the overall status alone. A persistentFailure needs a fix and a reset.
source: handoff
```

```question
prompt: You need to change a field's analyzer on the live Northbank index. How do you do it without downtime?
answer: Build a new index version with the change, load it and verify it, then repoint the alias the app uses. Wait for propagation (up to 10 seconds) before deleting the old index.
explanation: >-
  The app never changes the name it calls. Deleting an index while an alias maps to it fails with 400, which protects
  you from cutting the live path.
```

```question
prompt: Throttled queries rise every night between 01:00 and 02:00 and are near zero otherwise. What is the likely cause and the first remedy?
answer: A scheduled indexer or bulk load runs then, on the same nodes that serve queries. Move or slow the indexing, or add replicas if that window must also serve peak traffic.
explanation: >-
  Correlate the throttling window with indexer start and end times in the run history before buying capacity.
```

## Hands-on

`samples.ts` holds synthetic resource-log blobs in the shape a diagnostic setting writes to Blob storage, and an indexer status response. Implement in `index.ts`:

- `parseLogBlob(json)`: keep valid `OperationLogs` records and count the rest as skipped.
- `percentile(values, p)`: nearest rank.
- `queryStats(records)`: query count, throttled (503), other failures, throttling rate, and p50 and p95 over successful queries.
- `evaluateAlerts(stats, thresholds)`: throttling, latency and error alerts, or `insufficient-data` when the window is too small.
- `indexerFindings(status)`: overall error and persistent failure as critical; repeated transient failures and failed items as warnings.
- `aliasSwapPlan(alias, current, next, counts)`: the REST calls for a zero-downtime swap on `api-version=2026-10-01`, refused for an index that isn't fully loaded.

## Recap and next

You can read the platform metrics and know their limits, turn resource logs into a throttling rate and p95 latency, set alerts that don't fire on noise, read indexer run history past the overall status, and rebuild an index behind an alias with no downtime. **Next:** step 11.3 (Shut down, verify and capstone) shuts the course down, verifies cost is zero, and checks that everything you built is present and passing.

## Further reading

- [Monitor query requests (metrics, logs, alerts)](https://learn.microsoft.com/en-us/azure/search/search-monitor-queries)
- [Monitoring data reference (metrics and log schema)](https://learn.microsoft.com/en-us/azure/search/monitor-azure-cognitive-search-data-reference)
- [Configure diagnostic logging](https://learn.microsoft.com/en-us/azure/search/search-monitor-enable-logging)
- [Monitor indexer status and results](https://learn.microsoft.com/en-us/azure/search/search-monitor-indexers)
- [Create an index alias](https://learn.microsoft.com/en-us/azure/search/search-how-to-alias)
