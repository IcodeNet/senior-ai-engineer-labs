import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { monitorSignals, type MonitorPolicy, type SignalRecord } from "./index.ts";

const HOUR = 3_600_000;
const POLICY: MonitorPolicy = { windowMs: HOUR, minGroundedness: 3, minSamples: 20, maxPassRateDropPoints: 10, maxBlockRateRisePoints: 5, maxP95RiseMs: 1000 };
/** n records in window w: the first `failGrounding` fail grounding, the next `blocked` fail safety, durations 1000 + k ms. */
const window = (w: number, n: number, opts: { failGrounding?: number; blocked?: number; slowBy?: number } = {}): SignalRecord[] =>
  Array.from({ length: n }, (_, k) => ({
    traceId: `t${w}-${k}`,
    timeMs: w * HOUR + k * 1000,
    durationMs: 1000 + k * 10 + (opts.slowBy ?? 0),
    groundedness: k < (opts.failGrounding ?? 0) ? 2 : 4,
    citationsResolved: true,
    safetyPassed: !(k >= (opts.failGrounding ?? 0) && k < (opts.failGrounding ?? 0) + (opts.blocked ?? 0)),
  }));
const kinds = (r: ReturnType<typeof monitorSignals>) => r.alerts.map((a) => `${a.window}:${a.kind}`);

describe("the windowed monitor", () => {
  test("steady traffic gives per-window metrics and no alerts", () => {
    const result = monitorSignals([...window(0, 40, { failGrounding: 4, blocked: 1 }), ...window(1, 40, { failGrounding: 5, blocked: 1 })], POLICY);
    assert.deepEqual(result.alerts, []);
    assert.deepEqual(
      result.windows.map((w) => [w.index, w.samples, w.passRateBp, w.blockRateBp, w.status]),
      [
        [0, 40, 9000, 250, "baseline"],
        [1, 40, 8750, 250, "compared"],
      ],
    );
    assert.equal(result.windows[0].p95Ms, 1370, "nearest rank: the 38th of 40 sorted durations (1000 + 37 * 10)");
  });

  test("a grounding drop of the threshold or more alerts with a plain reason; just under it doesn't", () => {
    const drop = monitorSignals([...window(0, 40, { failGrounding: 4 }), ...window(1, 40, { failGrounding: 8 })], POLICY);
    assert.deepEqual(drop.alerts, [{ window: 1, kind: "grounding-drop", reason: "window 1 grounding pass rate 80.0% is 10.0 points below the baseline's 90.0% (alert at 10.0 points; 40 records)" }]);
    const under = monitorSignals([...window(0, 40, { failGrounding: 4 }), ...window(1, 40, { failGrounding: 7 })], POLICY);
    assert.deepEqual(under.alerts, [], "7.5 points is under the 10-point rule");
  });

  test("a rise in safety blocks or p95 latency alerts; an improvement never does", () => {
    const safety = monitorSignals([...window(0, 40, { blocked: 1 }), ...window(1, 40, { blocked: 3 })], POLICY);
    assert.deepEqual(kinds(safety), ["1:safety-rise"]);
    assert.match(safety.alerts[0].reason, /safety-block rate 7\.5% is 5\.0 points above the baseline's 2\.5%/);
    const slow = monitorSignals([...window(0, 40), ...window(1, 40, { slowBy: 1000 })], POLICY);
    assert.deepEqual(kinds(slow), ["1:latency-rise"]);
    assert.match(slow.alerts[0].reason, /p95 latency 2370 ms is 1000 ms above the baseline's 1370 ms/);
    const better = monitorSignals([...window(0, 40, { failGrounding: 10, blocked: 5 }), ...window(1, 40)], POLICY);
    assert.deepEqual(better.alerts, []);
    const noLatencyRule = monitorSignals([...window(0, 40), ...window(1, 40, { slowBy: 5000 })], { ...POLICY, maxP95RiseMs: undefined });
    assert.deepEqual(noLatencyRule.alerts, []);
  });

  test("tiny windows are reported but never alert; empty windows and a tiny baseline do alert", () => {
    const tiny = monitorSignals([...window(0, 40), ...window(1, 3, { failGrounding: 3 })], POLICY);
    assert.deepEqual(tiny.alerts, []);
    assert.equal(tiny.windows[1].status, "too-small");
    const gap = monitorSignals([...window(0, 40), ...window(2, 40)], POLICY);
    assert.deepEqual(kinds(gap), ["1:no-data"]);
    assert.deepEqual([gap.windows[1].samples, gap.windows[1].passRateBp, gap.windows[1].p95Ms], [0, null, null]);
    const smallBase = monitorSignals([...window(0, 5), ...window(1, 40)], POLICY);
    assert.deepEqual(smallBase, { windows: [], alerts: [{ window: 0, kind: "baseline-too-small", reason: "the baseline window has 5 records, fewer than minSamples (20): nothing can be compared" }] });
  });

  test("bad input is refused fail-closed with reasons, and never throws", () => {
    const good = window(0, 40);
    const refused = (records: unknown, policy: unknown = POLICY) => {
      let r: ReturnType<typeof monitorSignals> | undefined;
      assert.doesNotThrow(() => (r = monitorSignals(records as SignalRecord[], policy as MonitorPolicy)));
      assert.deepEqual(r!.windows, []);
      assert.ok(r!.alerts.length > 0 && r!.alerts.every((a) => a.kind === "invalid-input"));
      return r!.alerts.map((a) => a.reason).join("\n");
    };
    assert.match(refused([]), /no records: an empty feed is not a healthy one/);
    assert.match(refused(null), /records must be a list/);
    assert.match(refused([good[1], good[0]]), /earlier than the record before it/);
    assert.match(refused([good[0], { ...good[1], timeMs: good[0].timeMs }]), /repeats the previous timestamp/);
    assert.match(refused([good[0], { ...good[1], traceId: good[0].traceId }]), /appears twice/);
    for (const bad of [Number.NaN, Infinity, -1, "5"]) assert.match(refused([{ ...good[0], timeMs: bad }]), /timeMs must be a finite number/, String(bad));
    assert.match(refused([{ ...good[0], groundedness: Number.NaN }]), /groundedness must be a finite number from 1 to 5/);
    assert.match(refused([{ ...good[0], safetyPassed: "yes" }]), /safetyPassed must be true or false/);
    assert.match(refused([Object.create(good[0])]), /traceId must be a non-empty string/, "inherited fields don't count");
    assert.match(refused([null, 3]), /records\[0\] must be an object[\s\S]*records\[1\] must be an object/);
    assert.match(refused(good, { ...POLICY, windowMs: 0 }), /windowMs must be a positive integer/);
    assert.match(refused(good, { ...POLICY, minSamples: 0.5 }), /minSamples must be an integer/);
    assert.match(refused(good, { ...POLICY, maxPassRateDropPoints: Number.NaN }), /maxPassRateDropPoints must be more than 0/);
    assert.match(refused(good, Object.create(POLICY)), /windowMs must be a positive integer/);
    const trap = new Proxy(good, { get: () => { throw new Error("trap"); } });
    assert.match(refused(trap), /input could not be read: trap/);
  });

  test("property: over many seeded feeds it never throws, is deterministic, and only alerts on windows that meet the rules", () => {
    let seed = 11;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let run = 0; run < 300; run++) {
      const records: SignalRecord[] = [];
      let t = Math.floor(rnd() * 1000);
      const total = Math.floor(rnd() * 200);
      for (let i = 0; i < total; i++) {
        t += 1 + Math.floor(rnd() * 120_000);
        records.push({ traceId: `r${run}-${i}`, timeMs: t, durationMs: Math.floor(rnd() * 5000), groundedness: 1 + Math.floor(rnd() * 5), citationsResolved: rnd() > 0.1, safetyPassed: rnd() > 0.05 });
      }
      if (rnd() < 0.2 && records.length > 1) records[Math.floor(rnd() * records.length)].timeMs = Number.NaN;
      const policy: MonitorPolicy = { ...POLICY, minSamples: 1 + Math.floor(rnd() * 20) };
      const a = monitorSignals(records, policy);
      assert.deepEqual(monitorSignals(structuredClone(records), policy), a, "the same input gives the same output");
      if (a.alerts.some((x) => x.kind === "invalid-input" || x.kind === "baseline-too-small")) {
        assert.deepEqual(a.windows, []);
        continue;
      }
      assert.equal(a.windows.reduce((s, w) => s + w.samples, 0), records.length, "every record lands in exactly one window");
      for (const alert of a.alerts) {
        const w = a.windows[alert.window!];
        if (alert.kind === "no-data") assert.equal(w.samples, 0);
        else assert.ok(w.samples >= policy.minSamples && w.status === "compared", "only windows with enough samples alert");
      }
    }
  });
});
