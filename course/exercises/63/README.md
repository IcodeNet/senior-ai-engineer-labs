# Capacity and cost

> **Cost notice.** This step is offline: it makes no Azure calls and costs nothing. Its prices are fixtures, not quotes.

## Concept

Every earlier module ran Northbank on one Basic search unit. Production asks harder questions: how many queries a second at peak, what availability the business has promised, how big the index grows, and what it all costs each month. On dedicated tiers you answer them with three settings: the **tier**, the number of **replicas** and the number of **partitions**.

```text
              partitions (storage, vector
              quota, indexing)
              ┌─────────┬─────────┐
replicas  r1  │ P1 copy │ P2 copy │
(queries, r2  │ P1 copy │ P2 copy │
 SLA)     r3  │ P1 copy │ P2 copy │
              └─────────┴─────────┘

search units = replicas × partitions,
billed per unit, per hour, around the clock

3 replicas × 2 partitions = 6 search units
                          = 6 × the tier's hourly rate
```

Why a senior engineer cares: capacity is the largest line on a search bill, and it is fixed. A service that idles at night costs as much as one at peak. Sizing from measurements, with the reasons written down, is what keeps that line defensible in a design review.

## Theory

**Tiers set the ceiling.** The tier fixes the partition size, the vector quota per partition, the maximum number of indexes and the per-unit price. Microsoft Learn lists these limits (checked 2026-11-29, for services created after May 2024 in regions with higher-capacity partitions):

| Tier | Storage per partition | Vector quota per partition | Max replicas | Max partitions | Max indexes |
|---|---|---|---|---|---|
| Basic | 15 GB | 5 GB | 3 | 3 | 15 |
| S1 | 160 GB | 35 GB | 12 | 12 | 50 |
| S2 | 512 GB | 150 GB | 12 | 12 | 200 |
| S3 | 1,024 GB | 300 GB | 12 | 12 | 200 |
| L1 | 2,048 GB | 150 GB | 12 | 12 | 10 |
| L2 | 4,096 GB | 300 GB | 12 | 12 | 10 |

Older services and a few regions have lower limits, and older Basic services allow only one partition. Standard and Storage Optimized services allow at most 36 search units. Check the limits page for your own service before you plan.

**Partitions are for storage, vectors and indexing.** Partition counts divide 12 evenly (1, 2, 3, 4, 6 or 12), so a need for five becomes six. Vector quotas are hard limits: indexing fails when a vector index outgrows them, and a large vector workload can need more partitions than its text does. More partitions also spread indexing work, but partitions are not an SLA consideration.

**Replicas are for queries and availability.** Each replica holds a full copy of the index and serves queries, so QPS capacity grows roughly linearly with replicas. The only reliable per-replica QPS number is one you measure with a load test on your own queries. Semantic ranking, vector and hybrid queries, filters and large `top` values all cost more per query. The SLA needs **two replicas for read** (queries) and **three for read-write** (queries and indexing). One replica has no SLA, and a single node being patched means a brief outage.

**What drives latency.** Query complexity (hybrid plus semantic adds work), index size per partition, concurrent indexing on the same nodes, and throttling once requests exceed capacity. Adding replicas helps when the load is concurrency. It doesn't help when one query is slow on its own: fix the query, the schema or the `top`, and measure again (step 11.2, Monitoring and operations).

**Cost is linear and continuous.** Monthly cost is search units × hourly rate × 730 hours. The semantic ranker, Azure OpenAI tokens, Blob storage and Log Analytics ingestion are billed separately. Scaling isn't instant (it can take from minutes to hours), so plan headroom for growth and peaks instead of hoping to react. The Serverless pricing model bills compute and storage by consumption and has no replicas or partitions; it can't be migrated to or from the dedicated tiers, so you choose between them up front.

**Failure modes.** Watch for a plan built from a vendor QPS figure instead of a load test, one replica in production with an SLA promised to the business, vectors forgotten in the storage maths, and old index versions kept behind aliases that silently consume the index count.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Plan and manage costs of a Foundry IQ (Azure AI Search) service](https://learn.microsoft.com/en-us/azure/search/search-sku-manage-costs) · doc · about 20 min · alongside this step. What a service bills for by search unit and add-on, and how to monitor and reduce it.
> - [Tips for better performance in Foundry IQ (Azure AI Search)](https://learn.microsoft.com/en-us/azure/search/search-performance-tips) · doc · about 20 min · to go deeper. Works through when a higher tier costs the same as more units on a lower one, and query designs that cost capacity.
<!-- learn:end -->

## Check questions

```question
prompt: Northbank needs a read-write SLA. What is the minimum number of replicas?
options:
  - One, because the SLA counts partitions
  - Two, because two replicas cover queries and indexing
  - Three
  - Twelve
answer: Three
explanation: >-
  The SLA needs two replicas for read (queries only) and three for read-write (queries and indexing). The number of
  partitions isn't an SLA consideration.
```

```question
prompt: Queries are slow at peak but each query is fast when the service is quiet. Which do you add, replicas or partitions, and why?
answer: Replicas. The symptom is concurrency, and each replica serves queries from a full copy of the index. Partitions add storage and indexing capacity, not query concurrency.
explanation: >-
  If a single query is slow when the service is idle, more replicas won't help; look at query complexity, top, filters and
  semantic ranking first.
source: handoff
```

```question
prompt: An S1 service needs 5.2 partitions' worth of storage with headroom. How many partitions do you set, and what happens to the bill?
answer: Six, because partition counts divide 12 (1, 2, 3, 4, 6 or 12). With one replica that is six search units, so six times the S1 hourly rate every hour.
explanation: >-
  Rounding up to an accepted count is part of the cost, so a storage estimate just over a boundary is worth checking
  against a bigger tier or a smaller schema.
```

```question
prompt: Your text index is 3 GB, but indexing fails on Basic with a quota error. What is the likely cause?
answer: The vector index outgrew the Basic vector quota (5 GB per partition). Vector quotas are hard limits separate from storage. Add partitions, reduce dimensions or use compression, or move to a tier with a bigger vector quota.
explanation: >-
  Plan vectors and storage separately and take the larger partition count; step 4.3 (Vector fields, HNSW and profiles) shows how dimensions and HNSW
  parameters drive vector size.
```

```question
prompt: A colleague proposes stopping the search service overnight to save money. What do you tell them?
answer: A dedicated search service can't be paused. It bills every search unit every hour while it exists; only scaling down or deleting it stops the charge.
explanation: >-
  That is why the course has a shutdown and verify procedure (step 11.3, Shut down, verify and capstone) instead of a stop button.
source: handoff
```

## Hands-on

`limits.ts` holds the tier limits from Microsoft Learn with the date they were checked, and illustrative prices per search unit per hour as a fixture. Implement in `index.ts`:

- `replicasFor(workload)`: replicas for peak QPS with headroom, from a measured per-replica rate, never below the SLA floor.
- `partitionsFor(tier, workload)`: the smallest accepted partition count that holds both storage and vectors with headroom, or `null`.
- `costOf(tier, replicas, partitions, prices)`: search units, hourly and monthly cost (730 hours), refusing a tier without a price.
- `planCapacity(workload, prices)`: the cheapest tier that meets indexes, storage, vectors, replicas and the 36-unit cap, with the reason each other tier was rejected.

The tests size Northbank today, then add an SLA, more indexes, more load and a very large index, and check each change against the numbers worked out by hand.

## Recap and next

You can explain what tiers, replicas, partitions and search units control, why the SLA needs two or three replicas, why vectors can drive partitions, and how to turn a measured workload into a costed recommendation with reasons. **Next:** step 11.2 (Monitoring and operations) watches the service in operation: metrics, logs, alerts, indexer health and zero-downtime rebuilds.
