/**
 * Dedicated-tier service limits for Azure AI Search, from Microsoft Learn "Service limits" (checked 2026-11-29).
 * Storage and vector quotas are the per-partition values for services created after May 17, 2024 in regions with
 * higher-capacity partitions (most regions). Older services, and a few regions, have lower limits: check yours.
 */
export type Tier = "basic" | "standard" | "standard2" | "standard3" | "storage_optimized_l1" | "storage_optimized_l2";

export interface TierLimits {
  maxReplicas: number;
  maxPartitions: number;
  /** GB of index storage per partition. */
  storageGbPerPartition: number;
  /** GB of vector index quota per partition. */
  vectorGbPerPartition: number;
  maxIndexes: number;
}

export const LIMITS_CHECKED_ON = "2026-11-29";

/** In order of the planner's preference when two tiers cost the same. */
export const LIMITS: Record<Tier, TierLimits> = {
  basic: { maxReplicas: 3, maxPartitions: 3, storageGbPerPartition: 15, vectorGbPerPartition: 5, maxIndexes: 15 },
  standard: { maxReplicas: 12, maxPartitions: 12, storageGbPerPartition: 160, vectorGbPerPartition: 35, maxIndexes: 50 },
  standard2: { maxReplicas: 12, maxPartitions: 12, storageGbPerPartition: 512, vectorGbPerPartition: 150, maxIndexes: 200 },
  standard3: { maxReplicas: 12, maxPartitions: 12, storageGbPerPartition: 1024, vectorGbPerPartition: 300, maxIndexes: 200 },
  storage_optimized_l1: { maxReplicas: 12, maxPartitions: 12, storageGbPerPartition: 2048, vectorGbPerPartition: 150, maxIndexes: 10 },
  storage_optimized_l2: { maxReplicas: 12, maxPartitions: 12, storageGbPerPartition: 4096, vectorGbPerPartition: 300, maxIndexes: 10 },
};

/** Partition counts a service accepts (they divide 12 evenly). */
export const PARTITION_COUNTS = [1, 2, 3, 4, 6, 12];
/** Replicas × partitions may not exceed 36 search units on Standard and Storage Optimized tiers. */
export const MAX_SEARCH_UNITS = 36;
/** Replicas the SLA requires: two for queries (read), three for queries and indexing (read-write). */
export const SLA_REPLICAS = { none: 1, read: 2, "read-write": 3 } as const;
export const HOURS_PER_MONTH = 730;

/**
 * Illustrative list prices per search unit per hour, in USD. These are fixtures for the exercise, not quotes:
 * run `npm run azure:prices` or read the Azure pricing page for your region and agreement.
 */
export const PRICES_FIXTURE = {
  currency: "USD",
  perSearchUnitHour: {
    basic: 0.101,
    standard: 0.336,
    standard2: 1.344,
    standard3: 2.688,
    storage_optimized_l1: 3.84,
    storage_optimized_l2: 7.68,
  } as Partial<Record<Tier, number>>,
};
