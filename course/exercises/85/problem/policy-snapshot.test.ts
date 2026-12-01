import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { monitorSignals, type MonitorPolicy, type SignalRecord } from "./index.ts";

const HOUR = 3_600_000;
const POLICY: MonitorPolicy = { windowMs: HOUR, minGroundedness: 3, minSamples: 20, maxPassRateDropPoints: 10, maxBlockRateRisePoints: 5, maxP95RiseMs: 1000 };
const window = (w: number, n: number, opts: { failGrounding?: number; blocked?: number; slowBy?: number } = {}): SignalRecord[] =>
  Array.from({ length: n }, (_, i) => ({
    traceId: `w${w}-${i}`,
    timeMs: w * HOUR + i * 1000,
    durationMs: 800 + i + (opts.slowBy ?? 0),
    groundedness: i < (opts.failGrounding ?? 0) ? 2 : 4.5,
    citationsResolved: true,
    safetyPassed: i >= (opts.blocked ?? 0),
  }));
const kinds = (r: ReturnType<typeof monitorSignals>) => r.alerts.map((a) => `${a.window}:${a.kind}`);
/** A policy whose `key` is `first` on the first read and `later` on every read after it. */
const shifting = (key: string, first: unknown, later: unknown, base: Record<string, unknown> = { ...POLICY }): MonitorPolicy => {
  let reads = 0;
  const p = { ...base };
  delete p[key];
  Object.defineProperty(p, key, { enumerable: true, get: () => (reads++ === 0 ? first : later) });
  return p as unknown as MonitorPolicy;
};

describe("the policy is read once, so the checked values are the ones used", () => {
  const records = [...window(0, 40), ...window(1, 40, { failGrounding: 20, blocked: 10, slowBy: 2000 })];
  const expectedKinds = () => kinds(monitorSignals(records, POLICY));

  test("a threshold that changes after the check can't skip an alert", () => {
    const expected = expectedKinds();
    assert.deepEqual(expected, ["1:grounding-drop", "1:safety-rise", "1:latency-rise"]);
    assert.deepEqual(kinds(monitorSignals(records, shifting("maxPassRateDropPoints", 10, 1e9))), expected);
    assert.deepEqual(kinds(monitorSignals(records, shifting("maxBlockRateRisePoints", 5, 1e9))), expected);
    assert.deepEqual(kinds(monitorSignals(records, shifting("maxP95RiseMs", 1000, 1e12))), expected);
    assert.deepEqual(kinds(monitorSignals(records, shifting("minSamples", 20, 1e9))), expected);
  });

  test("a value that is valid only after the first read is refused", () => {
    const r = monitorSignals(records, shifting("windowMs", -1, HOUR));
    assert.deepEqual(kinds(r), ["null:invalid-input"]);
    assert.match(r.alerts[0].reason, /windowMs must be a positive integer/);
  });

  test("floors are read once too", () => {
    let reads = 0;
    const floors = { maxBlockRatePercent: 100 };
    Object.defineProperty(floors, "minPassRatePercent", { enumerable: true, get: () => (reads++ === 0 ? 90 : 0) });
    const withFloors = kinds(monitorSignals(records, { ...POLICY, floors: { minPassRatePercent: 90, maxBlockRatePercent: 100 } }));
    assert.ok(withFloors.includes("1:floor-breach"));
    assert.deepEqual(kinds(monitorSignals(records, { ...POLICY, floors })), withFloors);
  });
});
