/** One resource log record (category OperationLogs), as written to Blob storage by a diagnostic setting. */
export interface LogRecord {
  time: string;
  operationName: string;
  resultType: "Success" | "Failed";
  /** The HTTP status code. */
  resultSignature: number;
  durationMS: number;
  indexName?: string;
}

export interface QueryStats {
  queries: number;
  throttled: number;
  failed: number;
  /** throttled / queries, from 0 to 1. */
  throttlingRate: number;
  /** Percentiles over successful queries only: a throttled request returns fast and would hide the tail. */
  p50Ms: number;
  p95Ms: number;
}

export interface Thresholds {
  /** Alert when the throttling rate is at or above this fraction. */
  throttlingRate: number;
  /** Alert when p95 latency is above this many milliseconds. */
  p95Ms: number;
  /** Below this many queries, report "insufficient-data" instead of judging the window. */
  minQueries: number;
}

export type AlertKind = "throttling" | "latency" | "errors" | "insufficient-data";
export interface Alert {
  kind: AlertKind;
  message: string;
}

/** HTTP 503 is how the service signals a throttled request. */
export const THROTTLED_STATUS = 503;
export const QUERY_OPERATION = "Query.Search";

/** Parse a resource-log blob ({ records: [...] }), keeping valid OperationLogs records and counting the rest. */
export function parseLogBlob(json: string): { records: LogRecord[]; skipped: number } {
  // TODO: JSON.parse; throw TypeError unless records is an array. Keep records with category OperationLogs, string time and
  // TODO: operationName, resultType Success or Failed, integer resultSignature and durationMS >= 0; count the rest as skipped.
  // TODO: Copy properties.IndexName to indexName when it is a string.
  throw new Error("Not implemented: parseLogBlob");
}

/** Nearest-rank percentile: the smallest value with at least p% of values at or below it. 0 for no values. */
export function percentile(values: number[], p: number): number {
  // TODO: RangeError unless 0 < p <= 100; 0 for an empty list; otherwise sort a copy and return the value at rank ceil(p/100 × n).
  throw new Error("Not implemented: percentile");
}

/** Throttling rate and latency percentiles for Query.Search records. */
export function queryStats(records: LogRecord[]): QueryStats {
  // TODO: only Query.Search records. throttled = status 503; failed = other statuses >= 400; percentiles over statuses < 400.
  throw new Error("Not implemented: queryStats");
}

/** Alert conditions for one window. Too little data is reported as such, never as healthy. */
export function evaluateAlerts(stats: QueryStats, thresholds: Thresholds): Alert[] {
  // TODO: fewer than minQueries → only insufficient-data. Otherwise throttling when rate >= threshold, latency when p95 > threshold,
  // TODO: errors when failed > 0, in that order.
  throw new Error("Not implemented: evaluateAlerts");
}

export interface IndexerExecution {
  status: "success" | "inProgress" | "transientFailure" | "persistentFailure" | "reset";
  errorMessage: string | null;
  itemsFailed: number;
  errors: { key: string; errorMessage: string }[];
}
export interface IndexerStatus {
  name: string;
  status: "running" | "error" | "unknown";
  lastResult: IndexerExecution | null;
  /** Most recent first, up to 50 runs. */
  executionHistory: IndexerExecution[];
}
export interface IndexerFinding {
  severity: "critical" | "warning";
  message: string;
}

/** Read indexer run history: overall error, persistent failure, repeated transient failures and failed items. */
export function indexerFindings(status: IndexerStatus, repeatedFailures = 3): IndexerFinding[] {
  // TODO: critical for overall status error and for a lastResult persistentFailure; a warning when the most recent runs are
  // TODO: transientFailure at least repeatedFailures times in a row; a warning for itemsFailed in the latest successful run.
  throw new Error("Not implemented: indexerFindings");
}

export interface AliasSwap {
  method: "PUT" | "DELETE";
  path: string;
  body?: { name: string; indexes: string[] };
  /** Seconds to wait before this request. */
  waitSeconds?: number;
}

export const API_VERSION = "2026-10-01";

/**
 * A zero-downtime rebuild: build and check the new index, point the alias at it, wait for the update to propagate,
 * then delete the old index. Refuses when the new index is the current one or hasn't been fully loaded.
 */
export function aliasSwapPlan(alias: string, current: string, next: string, counts: { expected: number; actual: number }): AliasSwap[] {
  // TODO: refuse next === current and an incompletely loaded next index. Then PUT the alias with indexes [next], and DELETE the
  // TODO: current index with waitSeconds 10 (alias updates take up to 10 seconds to propagate).
  throw new Error("Not implemented: aliasSwapPlan");
}
