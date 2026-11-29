import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { COST_MARKERS, REQUIRED } from "./requirements.ts";
import { checkArtefact, checkCompletion, costState, type ArtefactReport, type Snapshot } from "./index.ts";

const passing = (id: string): ArtefactReport => {
  const requirement = REQUIRED.find((r) => r.id === id)!;
  const metrics = Object.fromEntries(Object.entries(requirement.metrics ?? {}).map(([name, min]) => [name, Math.min(1, min + 0.05)]));
  return { present: true, testsPassed: true, metrics, heldOut: requirement.heldOut ?? false };
};
const finished = (): Snapshot => ({ artefacts: Object.fromEntries(REQUIRED.map((r) => [r.id, passing(r.id)])), costMarkers: [], outsideRecord: false });
const metricsReq = REQUIRED.find((r) => r.id === "retrieval-metrics")!;

describe("one artefact", () => {
  test("present, passing, on target and held out passes", () => {
    assert.equal(checkArtefact(metricsReq, passing("retrieval-metrics")).status, "pass");
  });
  test("missing and failing artefacts are reported with their module", () => {
    const missing = checkArtefact(metricsReq, undefined);
    assert.deepEqual([missing.status, missing.module], ["missing", 7]);
    assert.equal(checkArtefact(metricsReq, { ...passing("retrieval-metrics"), testsPassed: false }).status, "failing");
  });
  test("a metric that is absent, NaN or outside [0, 1] is invalid, not a pass", () => {
    for (const value of [undefined, Number.NaN, 1.7, -0.1]) {
      const report = { ...passing("retrieval-metrics"), metrics: { "recall@5": value as number, "ndcg@5": 0.9 } };
      assert.equal(checkArtefact(metricsReq, report).status, "invalid-metric", String(value));
    }
  });
  test("a metric under its target is below-target", () => {
    const result = checkArtefact(metricsReq, { ...passing("retrieval-metrics"), metrics: { "recall@5": 0.6, "ndcg@5": 0.9 } });
    assert.equal(result.status, "below-target");
    assert.match(result.detail, /recall@5 0.6 .*0.8/);
  });
  test("evaluation scored on tuning data does not count", () => {
    assert.equal(checkArtefact(metricsReq, { ...passing("retrieval-metrics"), heldOut: false }).status, "not-held-out");
  });
});

describe("cost state fails closed", () => {
  test("no markers and no outside record is verified zero", () => {
    assert.equal(costState({ costMarkers: [], outsideRecord: false }), "verified-zero");
  });
  test("an environment or may-exist marker means resources may exist", () => {
    assert.equal(costState({ costMarkers: [COST_MARKERS.env], outsideRecord: true }), "resources-may-exist");
    assert.equal(costState({ costMarkers: [COST_MARKERS.mayExist], outsideRecord: true }), "resources-may-exist");
  });
  test("the unknown marker wins over every other marker", () => {
    assert.equal(costState({ costMarkers: [COST_MARKERS.env, COST_MARKERS.unknown], outsideRecord: true }), "unknown");
  });
  test("deleting course/.azure before a verify passes leaves the state unknown, not zero", () => {
    assert.equal(costState({ costMarkers: [], outsideRecord: true }), "unknown");
  });
});

describe("course completion", () => {
  test("a finished course with cost verified zero is complete", () => {
    const report = checkCompletion(finished());
    assert.equal(report.complete, true);
    assert.equal(report.items.length, REQUIRED.length);
    assert.deepEqual(report.outstanding, { governance: 0, evaluation: 0, operations: 0 });
  });
  test("every artefact passing is not enough while resources may exist", () => {
    const report = checkCompletion({ ...finished(), costMarkers: [COST_MARKERS.mayExist], outsideRecord: true });
    assert.deepEqual([report.complete, report.cost], [false, "resources-may-exist"]);
  });
  test("outstanding items are counted per kind, in requirement order", () => {
    const snapshot = finished();
    snapshot.artefacts["security-trimming"] = undefined;
    snapshot.artefacts["answer-groundedness"] = { ...passing("answer-groundedness"), testsPassed: false };
    const report = checkCompletion(snapshot);
    assert.equal(report.complete, false);
    assert.deepEqual(report.outstanding, { governance: 1, evaluation: 1, operations: 0 });
    assert.deepEqual(report.items.filter((i) => i.status !== "pass").map((i) => i.id), ["security-trimming", "answer-groundedness"]);
  });
  test("a duplicated requirement is refused", () => {
    assert.throws(() => checkCompletion(finished(), [REQUIRED[0], REQUIRED[0]]), /twice/);
  });
});
