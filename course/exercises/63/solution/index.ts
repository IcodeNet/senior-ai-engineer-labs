import { HOURS_PER_MONTH, LIMITS, MAX_SEARCH_UNITS, PARTITION_COUNTS, SLA_REPLICAS, type Tier } from "./limits.ts";

export interface Workload {
  /** Index storage today, in GB (from GET /servicestats or index statistics). */
  indexGb: number;
  /** Vector index size today, in GB. */
  vectorGb: number;
  /** Number of indexes the service must hold (count every version you keep behind an alias). */
  indexes: number;
  /** Peak queries per second the service must serve. */
  peakQps: number;
  /** Queries per second one replica sustains for this workload, measured in a load test. */
  qpsPerReplica: number;
  /** Which SLA the service needs. */
  sla: keyof typeof SLA_REPLICAS;
  /** Growth headroom as a fraction: 0.3 plans for 30% more storage and load. */
  headroom: number;
}

export interface Prices {
  currency: string;
  perSearchUnitHour: Partial<Record<Tier, number>>;
}

export interface Cost {
  searchUnits: number;
  hourly: number;
  monthly: number;
}

export interface Plan extends Cost {
  tier: Tier;
  replicas: number;
  partitions: number;
  currency: string;
  /** Why each other tier was not chosen. */
  rejected: { tier: Tier; reason: string }[];
}

export const round = (value: number) => Math.round(value * 100) / 100;

/** Replicas: enough for peak QPS with headroom, and never fewer than the SLA requires. */
export function replicasFor(workload: Workload): number {
  if (!(workload.qpsPerReplica > 0)) throw new RangeError("qpsPerReplica must be positive");
  const forLoad = Math.ceil((workload.peakQps * (1 + workload.headroom)) / workload.qpsPerReplica);
  return Math.max(1, forLoad, SLA_REPLICAS[workload.sla]);
}

/** The smallest accepted partition count that holds storage and vectors with headroom, or null if the tier can't. */
export function partitionsFor(tier: Tier, workload: Workload): number | null {
  const limits = LIMITS[tier];
  const grow = 1 + workload.headroom;
  const needed = Math.max(
    1,
    Math.ceil((workload.indexGb * grow) / limits.storageGbPerPartition),
    Math.ceil((workload.vectorGb * grow) / limits.vectorGbPerPartition),
  );
  const count = PARTITION_COUNTS.find((p) => p >= needed && p <= limits.maxPartitions);
  return count ?? null;
}

/** Search units are replicas × partitions; every unit bills every hour. */
export function costOf(tier: Tier, replicas: number, partitions: number, prices: Prices): Cost {
  const rate = prices.perSearchUnitHour[tier];
  if (rate === undefined) throw new RangeError(`No price for ${tier}`);
  const searchUnits = replicas * partitions;
  const hourly = searchUnits * rate;
  return { searchUnits, hourly: round(hourly), monthly: round(hourly * HOURS_PER_MONTH) };
}

/** Recommend the cheapest tier, replicas and partitions that meet storage, vectors, indexes, load and SLA. */
export function planCapacity(workload: Workload, prices: Prices): Plan {
  const replicas = replicasFor(workload);
  const rejected: Plan["rejected"] = [];
  let best: Plan | undefined;
  for (const tier of Object.keys(LIMITS) as Tier[]) {
    const limits = LIMITS[tier];
    const partitions = partitionsFor(tier, workload);
    let reason: string | undefined;
    if (prices.perSearchUnitHour[tier] === undefined) reason = "no price supplied";
    else if (workload.indexes > limits.maxIndexes) reason = `needs ${workload.indexes} indexes; the tier allows ${limits.maxIndexes}`;
    else if (partitions === null) reason = "storage or vector quota exceeds the tier's maximum partitions";
    else if (replicas > limits.maxReplicas) reason = `needs ${replicas} replicas; the tier allows ${limits.maxReplicas}`;
    else if (tier !== "basic" && replicas * partitions > MAX_SEARCH_UNITS) reason = `needs ${replicas * partitions} search units; the maximum is ${MAX_SEARCH_UNITS}`;
    if (reason !== undefined || partitions === null) {
      rejected.push({ tier, reason: reason ?? "does not fit" });
      continue;
    }
    const cost = costOf(tier, replicas, partitions, prices);
    const plan: Plan = { tier, replicas, partitions, currency: prices.currency, rejected: [], ...cost };
    if (best === undefined || plan.hourly < best.hourly) {
      if (best !== undefined) rejected.push({ tier: best.tier, reason: `costs more (${best.monthly} ${best.currency}/month)` });
      best = plan;
    } else rejected.push({ tier, reason: `costs more (${plan.monthly} ${plan.currency}/month)` });
  }
  if (best === undefined) throw new RangeError("No tier fits this workload");
  return { ...best, rejected };
}
