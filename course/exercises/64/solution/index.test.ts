import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { INDEXER_STATUS, QUIET_LOG_BLOB, SAMPLE_LOG_BLOB } from "./samples.ts";
import { aliasSwapPlan, evaluateAlerts, indexerFindings, parseLogBlob, percentile, queryStats, type IndexerStatus } from "./index.ts";

const thresholds = { throttlingRate: 0.05, p95Ms: 250, minQueries: 10 };
const sample = () => parseLogBlob(SAMPLE_LOG_BLOB).records;

describe("diagnostic log records", () => {
  test("parses every OperationLogs record in the blob", () => {
    const { records, skipped } = parseLogBlob(SAMPLE_LOG_BLOB);
    assert.equal(records.length, 22);
    assert.equal(skipped, 0);
    assert.equal(records[0].indexName, "northbank-v2");
  });
  test("skips malformed records and other categories instead of guessing", () => {
    const blob = JSON.stringify({ records: [{ category: "OperationLogs" }, { category: "Other", time: "t", operationName: "Query.Search", resultType: "Success", resultSignature: 200, durationMS: 1 }, null] });
    assert.deepEqual(parseLogBlob(blob), { records: [], skipped: 3 });
  });
  test("a blob without a records array is refused", () => {
    assert.throws(() => parseLogBlob("{}"), TypeError);
  });
});

describe("percentiles", () => {
  test("nearest rank", () => {
    assert.equal(percentile([10, 20, 30, 40], 50), 20);
    assert.equal(percentile([10, 20, 30, 40], 95), 40);
    assert.equal(percentile([5], 95), 5);
    assert.equal(percentile([], 95), 0);
  });
  test("does not reorder the input", () => {
    const values = [3, 1, 2];
    percentile(values, 50);
    assert.deepEqual(values, [3, 1, 2]);
  });
});

describe("query statistics", () => {
  test("throttling rate counts 503s among Query.Search records only", () => {
    const stats = queryStats(sample());
    assert.deepEqual([stats.queries, stats.throttled, stats.failed], [20, 2, 1]);
    assert.equal(stats.throttlingRate, 0.1);
  });
  test("latency percentiles use successful queries, so fast rejections don't hide the tail", () => {
    const stats = queryStats(sample());
    assert.equal(stats.p50Ms, 48);
    assert.equal(stats.p95Ms, 310);
  });
});

describe("alerts", () => {
  test("the sample window raises throttling, latency and error alerts", () => {
    assert.deepEqual(evaluateAlerts(queryStats(sample()), thresholds).map((a) => a.kind), ["throttling", "latency", "errors"]);
  });
  test("a quiet window raises nothing", () => {
    assert.deepEqual(evaluateAlerts(queryStats(parseLogBlob(QUIET_LOG_BLOB).records), thresholds), []);
  });
  test("too few queries is reported as insufficient data, not as healthy", () => {
    const few = sample().slice(0, 5);
    assert.deepEqual(evaluateAlerts(queryStats(few), thresholds).map((a) => a.kind), ["insufficient-data"]);
  });
});

describe("indexer run history", () => {
  test("a running indexer can still be failing: repeated transient failures and failed items are flagged", () => {
    const findings = indexerFindings(INDEXER_STATUS as IndexerStatus);
    assert.deepEqual(findings.map((f) => f.severity), ["warning", "warning"]);
    assert.match(findings[0].message, /last 3 runs failed transiently/);
    assert.match(findings[1].message, /2 items failed.*faq-017/);
  });
  test("a persistent failure and an indexer in error are critical", () => {
    const run = { status: "persistentFailure" as const, errorMessage: "Credentials expired", itemsFailed: 0, errors: [] };
    const findings = indexerFindings({ name: "nb", status: "error", lastResult: run, executionHistory: [run] });
    assert.deepEqual(findings.map((f) => f.severity), ["critical", "critical"]);
    assert.match(findings[1].message, /reset/);
  });
});

describe("zero-downtime rebuild with an alias", () => {
  test("repoints the alias, then deletes the old index after propagation", () => {
    const plan = aliasSwapPlan("northbank", "northbank-v2", "northbank-v3", { expected: 120, actual: 120 });
    assert.deepEqual(plan, [
      { method: "PUT", path: "/aliases/northbank?api-version=2026-10-01", body: { name: "northbank", indexes: ["northbank-v3"] } },
      { method: "DELETE", path: "/indexes/northbank-v2?api-version=2026-10-01", waitSeconds: 10 },
    ]);
  });
  test("refuses to swap to a half-loaded index or to the same index", () => {
    assert.throws(() => aliasSwapPlan("northbank", "northbank-v2", "northbank-v3", { expected: 120, actual: 80 }), /80 of 120/);
    assert.throws(() => aliasSwapPlan("northbank", "northbank-v2", "northbank-v2", { expected: 1, actual: 1 }));
  });
});
