import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { LIMITS, PRICES_FIXTURE } from "./limits.ts";
import { costOf, partitionsFor, planCapacity, replicasFor, type Workload } from "./index.ts";

/** Northbank Support today: a small governed FAQ index with vectors. */
const northbank: Workload = { indexGb: 0.4, vectorGb: 0.3, indexes: 2, peakQps: 4, qpsPerReplica: 15, sla: "none", headroom: 0.3 };

describe("replicas", () => {
  test("one replica serves a light load without an SLA", () => {
    assert.equal(replicasFor(northbank), 1);
  });
  test("the SLA sets a floor: two replicas for read, three for read-write", () => {
    assert.equal(replicasFor({ ...northbank, sla: "read" }), 2);
    assert.equal(replicasFor({ ...northbank, sla: "read-write" }), 3);
  });
  test("peak QPS with headroom drives replicas above the SLA floor", () => {
    // 50 × 1.3 / 15 = 4.33 → 5
    assert.equal(replicasFor({ ...northbank, peakQps: 50, sla: "read" }), 5);
  });
  test("a non-positive per-replica rate is refused", () => {
    assert.throws(() => replicasFor({ ...northbank, qpsPerReplica: 0 }), RangeError);
  });
});

describe("partitions", () => {
  test("storage with headroom sets the partition count", () => {
    // 20 GB × 1.3 = 26 GB on Basic (15 GB per partition) → 2 partitions
    assert.equal(partitionsFor("basic", { ...northbank, indexGb: 20 }), 2);
  });
  test("vectors can need more partitions than storage does", () => {
    // 8 GB of vectors × 1.3 = 10.4 GB on Basic (5 GB per partition) → 3, although storage needs 1
    assert.equal(partitionsFor("basic", { ...northbank, vectorGb: 8 }), 3);
  });
  test("counts round up to a count the service accepts (5 becomes 6)", () => {
    // 600 GB × 1.3 = 780 GB on S1 (160 GB per partition) → 4.9 → 5 partitions needed → 6 accepted
    assert.equal(partitionsFor("standard", { ...northbank, indexGb: 600 }), 6);
  });
  test("a tier that can't hold the data returns null", () => {
    assert.equal(partitionsFor("basic", { ...northbank, indexGb: 40 }), null);
  });
});

describe("cost", () => {
  test("search units are replicas × partitions, billed every hour", () => {
    const cost = costOf("basic", 3, 1, PRICES_FIXTURE);
    assert.equal(cost.searchUnits, 3);
    assert.equal(cost.hourly, 0.3);
    assert.equal(cost.monthly, 221.19);
  });
  test("a tier without a price is refused, not guessed", () => {
    assert.throws(() => costOf("basic", 1, 1, { currency: "USD", perSearchUnitHour: {} }), RangeError);
  });
});

describe("planner", () => {
  test("Northbank fits one Basic search unit", () => {
    const plan = planCapacity(northbank, PRICES_FIXTURE);
    assert.deepEqual([plan.tier, plan.replicas, plan.partitions, plan.searchUnits, plan.monthly], ["basic", 1, 1, 1, 73.73]);
    assert.equal(plan.currency, "USD");
    assert.equal(plan.rejected.length, Object.keys(LIMITS).length - 1);
  });
  test("a read-write SLA triples the units and the bill", () => {
    const plan = planCapacity({ ...northbank, sla: "read-write" }, PRICES_FIXTURE);
    assert.deepEqual([plan.tier, plan.replicas, plan.searchUnits, plan.monthly], ["basic", 3, 3, 221.19]);
  });
  test("more indexes than Basic allows move the plan to S1, with the reason recorded", () => {
    const plan = planCapacity({ ...northbank, indexes: 20 }, PRICES_FIXTURE);
    assert.equal(plan.tier, "standard");
    assert.match(plan.rejected.find((r) => r.tier === "basic")!.reason, /20 indexes.*15/);
  });
  test("load beyond Basic's three replicas moves the plan up a tier", () => {
    const plan = planCapacity({ ...northbank, peakQps: 60 }, PRICES_FIXTURE);
    assert.deepEqual([plan.tier, plan.replicas], ["standard", 6]);
  });
  test("a very large index is cheapest on a storage-optimized tier", () => {
    const plan = planCapacity({ ...northbank, indexGb: 3000, vectorGb: 0, indexes: 3 }, PRICES_FIXTURE);
    assert.deepEqual([plan.tier, plan.partitions, plan.searchUnits], ["storage_optimized_l1", 2, 2]);
  });
  test("a plan over 36 search units is rejected on Standard tiers", () => {
    // 12 replicas (130 × 1.3 / 15 → 12) × 4 partitions on S1 (400 × 1.3 / 160 → 4) = 48 units
    const plan = planCapacity({ ...northbank, peakQps: 130, indexGb: 400, vectorGb: 0 }, PRICES_FIXTURE);
    assert.match(plan.rejected.find((r) => r.tier === "standard")!.reason, /48 search units.*36/);
    assert.ok(plan.replicas * plan.partitions <= 36);
  });
  test("tiers without a supplied price are skipped", () => {
    const plan = planCapacity(northbank, { currency: "USD", perSearchUnitHour: { standard: 0.336 } });
    assert.equal(plan.tier, "standard");
    assert.equal(plan.rejected.find((r) => r.tier === "basic")!.reason, "no price supplied");
  });
  test("a workload no tier can serve is refused", () => {
    assert.throws(() => planCapacity({ ...northbank, peakQps: 5000 }, PRICES_FIXTURE), RangeError);
  });
});
