/**
 * Sample Azure AI Search resource logs, in the shape diagnostic settings write to Blob storage: one root object,
 * `records`, holding log objects with the common schema (time, resourceId, category, operationName, resultType,
 * resultSignature, durationMS) and search-specific `properties`. Synthetic Northbank data, ten seconds of traffic.
 */
const RESOURCE = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-saiel-course-demo/providers/Microsoft.Search/searchServices/srch-northbank";

type Raw = Record<string, unknown>;
const query = (second: number, durationMS: number, status = 200, index = "northbank-v2"): Raw => ({
  time: `2026-11-29T10:00:${String(second).padStart(2, "0")}.000Z`,
  resourceId: RESOURCE,
  category: "OperationLogs",
  operationName: "Query.Search",
  operationVersion: "2026-10-01",
  resultType: status < 400 ? "Success" : "Failed",
  resultSignature: status,
  durationMS,
  properties: { Description: `POST /indexes('${index}')/docs/search.post.search`, Query: "?api-version=2026-10-01", IndexName: index, Documents: status < 400 ? 5 : 0 },
});

/** 20 queries: 2 throttled (503), 1 bad request (400), and a latency tail; plus non-query operations. */
export const SAMPLE_LOG_BLOB = JSON.stringify({
  records: [
    ...[42, 38, 51, 47, 40, 55, 61, 44, 39, 48, 52, 46, 57, 43, 49, 120, 310].map((ms, i) => query(i % 10, ms)),
    query(8, 2, 503),
    query(9, 3, 503),
    query(9, 6, 400),
    { ...query(1, 12), operationName: "ServiceStats" },
    { ...query(2, 90), operationName: "Indexes.Get" },
  ],
});

/** A healthy service: 20 fast queries, nothing throttled. */
export const QUIET_LOG_BLOB = JSON.stringify({ records: Array.from({ length: 20 }, (_, i) => query(i % 10, 30 + i)) });

/** Get Indexer Status (api-version=2026-10-01) for the Northbank Blob indexer: executionHistory is most recent first. */
export const INDEXER_STATUS = {
  name: "northbank-blob-indexer",
  status: "running",
  lastResult: { status: "transientFailure", errorMessage: "The data source is temporarily unavailable.", startTime: "2026-11-29T09:00:00Z", endTime: "2026-11-29T09:00:20Z", itemsProcessed: 0, itemsFailed: 0, errors: [] },
  executionHistory: [
    { status: "transientFailure", errorMessage: "The data source is temporarily unavailable.", startTime: "2026-11-29T09:00:00Z", endTime: "2026-11-29T09:00:20Z", itemsProcessed: 0, itemsFailed: 0, errors: [] },
    { status: "transientFailure", errorMessage: "The data source is temporarily unavailable.", startTime: "2026-11-29T08:00:00Z", endTime: "2026-11-29T08:00:20Z", itemsProcessed: 0, itemsFailed: 0, errors: [] },
    { status: "transientFailure", errorMessage: "The data source is temporarily unavailable.", startTime: "2026-11-29T07:00:00Z", endTime: "2026-11-29T07:00:20Z", itemsProcessed: 0, itemsFailed: 0, errors: [] },
    { status: "success", errorMessage: null, startTime: "2026-11-29T06:00:00Z", endTime: "2026-11-29T06:02:00Z", itemsProcessed: 120, itemsFailed: 2, errors: [{ key: "faq-017", errorMessage: "Document is missing a key field." }, { key: "faq-044", errorMessage: "Document is missing a key field." }] },
  ],
};
