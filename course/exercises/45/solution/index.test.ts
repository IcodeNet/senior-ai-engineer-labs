import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { gate, pairedBootstrapDiff, regressions, type Policy, type RunScores } from "./index.ts";

const IDS = Array.from({ length: 20 }, (_, i) => `e${String(i + 1).padStart(2, "0")}`);
const BASE_RECALL: number[] = IDS.map((_, i) => (i % 5 === 0 ? 0.5 : 1));
const BASE_MRR: number[] = IDS.map((_, i) => (i % 4 === 0 ? 0.5 : 1));
const run = (recall: number[], mrr = BASE_MRR): RunScores => ({ ids: IDS, metrics: { recall, mrr } });
const BASELINE = run(BASE_RECALL);
const POLICY: Policy = { metrics: { recall: { maxDrop: 0, critical: true, min: 0.6 }, mrr: { maxDrop: 0.1 } }, seed: 11 };
const change = (values: number[], at: number[], by: number) => values.map((v, i) => (at.includes(i) ? v + by : v));
const byMetric = (result: ReturnType<typeof gate>, metric: string) => result.results.find((r) => r.metric === metric)!;

describe("the paired bootstrap", () => {
  test("a consistent drop on every question is significant; the interval excludes 0", () => {
    const i = pairedBootstrapDiff([1, 1, 1, 1, 1], [0.9, 0.9, 0.9, 0.9, 0.9], { seed: 3 });
    assert.ok(Math.abs(i.meanDiff + 0.1) < 1e-12);
    assert.ok(i.high < 0);
  });

  test("one question moving is consistent with noise: the interval includes 0", () => {
    const i = pairedBootstrapDiff(BASE_RECALL, change(BASE_RECALL, [3], -0.5), { seed: 3 });
    assert.ok(i.meanDiff < 0 && i.high >= 0);
  });

  test("pairing cancels question difficulty that an unpaired view would see as noise", () => {
    const base = IDS.map((_, i) => (i < 10 ? 0.2 : 1));
    const cand = base.map((v) => v + 0.05);
    assert.ok(pairedBootstrapDiff(base, cand, { seed: 5 }).low > 0, "every question improved, so the paired interval is clearly above 0");
  });

  test("the interval is a pair of percentiles, not the extremes of the resampled differences", () => {
    const base = IDS.map(() => 1);
    const cand = base.map((v, i) => (i % 2 ? 0 : v));
    const wide = pairedBootstrapDiff(base, cand, { seed: 7 });
    const narrow = pairedBootstrapDiff(base, cand, { seed: 7, confidence: 0.5 });
    assert.ok(wide.low >= -0.75 && wide.high <= -0.25, `95% interval ${wide.low}..${wide.high} looks like min/max`);
    assert.ok(narrow.high - narrow.low < wide.high - wide.low);
  });

  test("runs of different length, too few questions and bad options are refused", () => {
    assert.throws(() => pairedBootstrapDiff([1, 0], [1]), /same number/);
    assert.throws(() => pairedBootstrapDiff([1], [1]), /at least two/);
    assert.throws(() => pairedBootstrapDiff([1, 0], [1, 0], { iterations: 5 }), RangeError);
  });
});

describe("the quality gate", () => {
  test("the same run passes", () => {
    assert.equal(gate(BASELINE, BASELINE, POLICY).verdict, "pass");
  });

  test("a change that lowers recall on several questions fails: recall is critical", () => {
    const result = gate(BASELINE, run(change(BASE_RECALL, [1, 2, 3, 6, 7, 8], -0.5)), POLICY);
    assert.equal(result.verdict, "fail");
    assert.equal(byMetric(result, "recall").reason, "significant drop in a critical metric");
    assert.equal(byMetric(result, "mrr").verdict, "pass");
  });

  test("critical overrides the tolerance: a significant drop fails even when it is within maxDrop", () => {
    const tolerant: Policy = { metrics: { recall: { maxDrop: 0.5, critical: true } }, seed: 11 };
    const candidate = run(change(BASE_RECALL, [1, 2, 3, 6, 7, 8], -0.5));
    const result = gate(BASELINE, candidate, tolerant);
    assert.deepEqual([result.verdict, byMetric(result, "recall").reason], ["fail", "significant drop in a critical metric"]);
    const notCritical = gate(BASELINE, candidate, { metrics: { recall: { maxDrop: 0.5 } }, seed: 11 });
    assert.equal(notCritical.verdict, "warn");
  });

  test("a drop on one question is noise: a warning, not a block", () => {
    const result = gate(BASELINE, run(change(BASE_RECALL, [3], -0.5)), POLICY);
    assert.equal(result.verdict, "warn");
    assert.equal(byMetric(result, "recall").reason, "drop within noise");
  });

  test("a small, consistent drop within tolerance warns; a larger one fails", () => {
    const small = gate(BASELINE, run(BASE_RECALL, BASE_MRR.map((v) => v - 0.05)), POLICY);
    assert.deepEqual([small.verdict, byMetric(small, "mrr").reason], ["warn", "significant but tolerated drop"]);
    const large = gate(BASELINE, run(BASE_RECALL, BASE_MRR.map((v) => v - 0.2)), POLICY);
    assert.deepEqual([large.verdict, byMetric(large, "mrr").reason], ["fail", "significant drop larger than 0.1"]);
  });

  test("an absolute minimum fails even when the baseline was just as bad", () => {
    const poor = run(IDS.map(() => 0.5));
    const result = gate(poor, poor, POLICY);
    assert.deepEqual([result.verdict, byMetric(result, "recall").reason], ["fail", "below the minimum of 0.6"]);
  });

  test("an improvement is reported as significant", () => {
    const result = gate(BASELINE, run(BASE_RECALL.map(() => 1)), POLICY);
    assert.deepEqual([result.verdict, byMetric(result, "recall").reason], ["pass", "significant improvement"]);
  });

  test("runs on different questions cannot be compared", () => {
    assert.throws(() => gate(BASELINE, { ...BASELINE, ids: [...IDS].reverse() }, POLICY), /different questions/);
    assert.throws(() => gate(BASELINE, { ids: IDS, metrics: { recall: BASE_RECALL } }, POLICY), /scores for mrr/);
    assert.throws(() => gate(BASELINE, run(BASE_RECALL.slice(1)), POLICY), /one score per question/);
  });

  test("the verdict is reproducible for the same scores and seed", () => {
    const candidate = run(change(BASE_RECALL, [3, 9], -0.5));
    assert.deepEqual(gate(BASELINE, candidate, POLICY), gate(BASELINE, candidate, POLICY));
  });
});

describe("what a reviewer reads", () => {
  test("regressed questions, largest drop first", () => {
    const candidate = run(change(change(BASE_RECALL, [2], -1), [7], -0.5));
    assert.deepEqual(regressions(BASELINE, candidate, "recall"), [
      { id: "e03", drop: 1 },
      { id: "e08", drop: 0.5 },
    ]);
    assert.throws(() => regressions(BASELINE, candidate, "ndcg"), /scores for ndcg/);
  });
});
