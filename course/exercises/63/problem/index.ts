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
  // TODO: throw RangeError unless qpsPerReplica > 0. Return the largest of 1, ceil(peakQps × (1 + headroom) / qpsPerReplica)
  // TODO: and SLA_REPLICAS[workload.sla].
  throw new Error("Not implemented: replicasFor");
}

/** The smallest accepted partition count that holds storage and vectors with headroom, or null if the tier can't. */
export function partitionsFor(tier: Tier, workload: Workload): number | null {
  // TODO: needed = max(1, ceil(indexGb × (1 + headroom) / storageGbPerPartition), ceil(vectorGb × (1 + headroom) / vectorGbPerPartition)).
  // TODO: return the first PARTITION_COUNTS value ≥ needed and ≤ the tier's maxPartitions, or null.
  throw new Error("Not implemented: partitionsFor");
}

/** Search units are replicas × partitions; every unit bills every hour. */
export function costOf(tier: Tier, replicas: number, partitions: number, prices: Prices): Cost {
  // TODO: throw RangeError when the tier has no price. searchUnits = replicas × partitions; hourly = units × rate;
  // TODO: monthly = hourly × HOURS_PER_MONTH. Round hourly and monthly with round().
  throw new Error("Not implemented: costOf");
}

/** Recommend the cheapest tier, replicas and partitions that meet storage, vectors, indexes, load and SLA. */
export function planCapacity(workload: Workload, prices: Prices): Plan {
  // TODO: for each tier in LIMITS order, reject it (with a reason) when it has no price, too few indexes, no partition count
  // TODO: that fits, too few replicas, or (not Basic) more than MAX_SEARCH_UNITS units. Keep the cheapest hourly plan; on a tie
  // TODO: keep the earlier tier. Every other tier goes in rejected. Throw RangeError if nothing fits.
  throw new Error("Not implemented: planCapacity");
}
