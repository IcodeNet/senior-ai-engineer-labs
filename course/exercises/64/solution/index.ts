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
  const root = JSON.parse(json) as { records?: unknown };
  if (!Array.isArray(root.records)) throw new TypeError("A resource-log blob has a records array");
  const records: LogRecord[] = [];
  let skipped = 0;
  for (const item of root.records as Record<string, unknown>[]) {
    const valid =
      item !== null &&
      typeof item === "object" &&
      item.category === "OperationLogs" &&
      typeof item.time === "string" &&
      typeof item.operationName === "string" &&
      (item.resultType === "Success" || item.resultType === "Failed") &&
      Number.isInteger(item.resultSignature) &&
      typeof item.durationMS === "number" &&
      item.durationMS >= 0;
    if (!valid) {
      skipped++;
      continue;
    }
    const properties = (item.properties ?? {}) as { IndexName?: unknown };
    records.push({
      time: item.time as string,
      operationName: item.operationName as string,
      resultType: item.resultType as LogRecord["resultType"],
      resultSignature: item.resultSignature as number,
      durationMS: item.durationMS as number,
      ...(typeof properties.IndexName === "string" ? { indexName: properties.IndexName } : {}),
    });
  }
  return { records, skipped };
}

/** Nearest-rank percentile: the smallest value with at least p% of values at or below it. 0 for no values. */
export function percentile(values: number[], p: number): number {
  if (!(p > 0 && p <= 100)) throw new RangeError("p must be in (0, 100]");
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil((p / 100) * sorted.length) - 1];
}

/** Throttling rate and latency percentiles for Query.Search records. */
export function queryStats(records: LogRecord[]): QueryStats {
  const queries = records.filter((r) => r.operationName === QUERY_OPERATION);
  const throttled = queries.filter((r) => r.resultSignature === THROTTLED_STATUS).length;
  const failed = queries.filter((r) => r.resultSignature >= 400 && r.resultSignature !== THROTTLED_STATUS).length;
  const ok = queries.filter((r) => r.resultSignature < 400).map((r) => r.durationMS);
  return {
    queries: queries.length,
    throttled,
    failed,
    throttlingRate: queries.length === 0 ? 0 : throttled / queries.length,
    p50Ms: percentile(ok, 50),
    p95Ms: percentile(ok, 95),
  };
}

/** Alert conditions for one window. Too little data is reported as such, never as healthy. */
export function evaluateAlerts(stats: QueryStats, thresholds: Thresholds): Alert[] {
  if (stats.queries < thresholds.minQueries)
    return [{ kind: "insufficient-data", message: `${stats.queries} queries in the window; at least ${thresholds.minQueries} are needed to judge it` }];
  const alerts: Alert[] = [];
  if (stats.throttlingRate >= thresholds.throttlingRate)
    alerts.push({ kind: "throttling", message: `${(stats.throttlingRate * 100).toFixed(1)}% of queries throttled (threshold ${(thresholds.throttlingRate * 100).toFixed(1)}%)` });
  if (stats.p95Ms > thresholds.p95Ms) alerts.push({ kind: "latency", message: `p95 latency ${stats.p95Ms} ms (threshold ${thresholds.p95Ms} ms)` });
  if (stats.failed > 0) alerts.push({ kind: "errors", message: `${stats.failed} queries failed with a client or server error other than throttling` });
  return alerts;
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
  const findings: IndexerFinding[] = [];
  if (status.status === "error") findings.push({ severity: "critical", message: `${status.name} is in error and needs a fix before it can run` });
  if (status.lastResult?.status === "persistentFailure")
    findings.push({ severity: "critical", message: `${status.name}: persistent failure; scheduled runs stop until you fix the cause and reset the indexer` });
  let streak = 0;
  for (const run of status.executionHistory) {
    if (run.status !== "transientFailure") break;
    streak++;
  }
  if (streak >= repeatedFailures)
    findings.push({ severity: "warning", message: `${status.name}: last ${streak} runs failed transiently (${status.executionHistory[0].errorMessage ?? "no message"}); a running status doesn't mean runs succeed` });
  const failedItems = status.executionHistory.find((run) => run.status === "success" && run.itemsFailed > 0);
  if (failedItems)
    findings.push({ severity: "warning", message: `${status.name}: ${failedItems.itemsFailed} items failed in the last successful run (${failedItems.errors.map((e) => e.key).join(", ")})` });
  return findings;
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
  if (next === current) throw new Error("The new index must differ from the one the alias points to");
  if (counts.actual < counts.expected) throw new Error(`${next} holds ${counts.actual} of ${counts.expected} documents; load it fully before the swap`);
  return [
    { method: "PUT", path: `/aliases/${alias}?api-version=${API_VERSION}`, body: { name: alias, indexes: [next] } },
    { method: "DELETE", path: `/indexes/${current}?api-version=${API_VERSION}`, waitSeconds: 10 },
  ];
}
