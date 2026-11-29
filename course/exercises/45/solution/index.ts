/** A seeded generator (mulberry32), so a gate gives the same verdict for the same scores. Provided. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Interval {
  meanDiff: number;
  low: number;
  high: number;
}

/**
 * Paired bootstrap of the difference candidate − baseline. Both runs score the same questions in the same order, so
 * each resample draws questions and takes their differences: question difficulty cancels out.
 */
export function pairedBootstrapDiff(baseline: number[], candidate: number[], options: { iterations?: number; seed?: number; confidence?: number } = {}): Interval {
  const { iterations = 2000, seed = 1, confidence = 0.95 } = options;
  if (baseline.length !== candidate.length) throw new Error("paired runs need the same number of questions");
  if (baseline.length < 2) throw new Error("a confidence interval needs at least two questions");
  if (!Number.isInteger(iterations) || iterations < 100) throw new RangeError("use at least 100 bootstrap iterations");
  if (!(confidence > 0 && confidence < 1)) throw new RangeError("confidence must be between 0 and 1");
  const diffs = candidate.map((c, i) => c - baseline[i]);
  const n = diffs.length;
  const random = mulberry32(seed);
  const means: number[] = [];
  for (let i = 0; i < iterations; i++) {
    let sum = 0;
    for (let j = 0; j < n; j++) sum += diffs[Math.floor(random() * n)];
    means.push(sum / n);
  }
  means.sort((x, y) => x - y);
  const tail = (1 - confidence) / 2;
  const at = (q: number) => means[Math.min(iterations - 1, Math.max(0, Math.floor(q * iterations)))];
  return { meanDiff: diffs.reduce((s, d) => s + d, 0) / n, low: at(tail), high: at(1 - tail) };
}

/** Per-question scores for one evaluation run, by metric, in the order of `ids`. */
export interface RunScores {
  ids: string[];
  metrics: Record<string, number[]>;
}
export interface MetricPolicy {
  /** The candidate's mean must not fall below this, whatever the baseline did. */
  min?: number;
  /** The largest drop in the mean that is tolerated even when it is significant. */
  maxDrop: number;
  /** A critical metric fails on any significant drop, however small. */
  critical?: boolean;
}
export interface Policy {
  metrics: Record<string, MetricPolicy>;
  iterations?: number;
  seed?: number;
  confidence?: number;
}
export type Verdict = "pass" | "warn" | "fail";
export interface MetricResult {
  metric: string;
  verdict: Verdict;
  baseline: number;
  candidate: number;
  interval: Interval;
  reason: string;
}

const mean = (values: number[]) => values.reduce((s, v) => s + v, 0) / values.length;

/** Compare a candidate run with the baseline, metric by metric, and give one overall verdict. */
export function gate(baseline: RunScores, candidate: RunScores, policy: Policy): { verdict: Verdict; results: MetricResult[] } {
  if (baseline.ids.length !== candidate.ids.length || baseline.ids.some((id, i) => id !== candidate.ids[i]))
    throw new Error("the runs cover different questions: compare runs on the same evaluation set");
  const results: MetricResult[] = [];
  for (const [metric, rule] of Object.entries(policy.metrics)) {
    const b = baseline.metrics[metric];
    const c = candidate.metrics[metric];
    if (!b || !c) throw new Error(`both runs need scores for ${metric}`);
    if (b.length !== baseline.ids.length || c.length !== candidate.ids.length) throw new Error(`${metric} needs one score per question`);
    const interval = pairedBootstrapDiff(b, c, policy);
    const row = { metric, baseline: mean(b), candidate: mean(c), interval };
    const significantDrop = interval.high < 0;
    if (rule.min !== undefined && row.candidate < rule.min) results.push({ ...row, verdict: "fail", reason: `below the minimum of ${rule.min}` });
    else if (significantDrop && (rule.critical || -interval.meanDiff > rule.maxDrop))
      results.push({ ...row, verdict: "fail", reason: rule.critical ? "significant drop in a critical metric" : `significant drop larger than ${rule.maxDrop}` });
    else if (interval.meanDiff < 0) results.push({ ...row, verdict: "warn", reason: significantDrop ? "significant but tolerated drop" : "drop within noise" });
    else results.push({ ...row, verdict: "pass", reason: interval.low > 0 ? "significant improvement" : "no drop" });
  }
  const verdict: Verdict = results.some((r) => r.verdict === "fail") ? "fail" : results.some((r) => r.verdict === "warn") ? "warn" : "pass";
  return { verdict, results };
}

/** The questions where the candidate scores lower, largest drop first: what a reviewer reads when the gate fails. */
export function regressions(baseline: RunScores, candidate: RunScores, metric: string): { id: string; drop: number }[] {
  const b = baseline.metrics[metric];
  const c = candidate.metrics[metric];
  if (!b || !c) throw new Error(`both runs need scores for ${metric}`);
  return baseline.ids
    .map((id, i) => ({ id, drop: b[i] - c[i] }))
    .filter((r) => r.drop > 0)
    .sort((x, y) => y.drop - x.drop || x.id.localeCompare(y.id));
}
