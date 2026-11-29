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
  // TODO: same length, at least 2 questions, iterations an integer >= 100, confidence in (0, 1). Take per-question
  // TODO: differences candidate - baseline, resample them with replacement using mulberry32(seed), sort the resampled means and read
  // TODO: the percentiles at (1-confidence)/2 and 1-(1-confidence)/2 (index floor(q * iterations), clamped). Return { meanDiff, low, high }.
  throw new Error("Not implemented: pairedBootstrapDiff");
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
  // TODO: refuse runs whose ids differ ("different questions"), missing metrics ("both runs need scores for <m>") and wrong lengths
  // TODO: ("<m> needs one score per question"). Per policy metric, in order: below min → fail "below the minimum of <min>";
  // TODO: high < 0 and (critical or drop > maxDrop) → fail "significant drop in a critical metric" / "significant drop larger than <maxDrop>";
  // TODO: meanDiff < 0 → warn "significant but tolerated drop" (high < 0) or "drop within noise"; else pass "significant improvement"
  // TODO: (low > 0) or "no drop". Overall: fail if any fail, else warn if any warn, else pass.
  throw new Error("Not implemented: gate");
}

/** The questions where the candidate scores lower, largest drop first: what a reviewer reads when the gate fails. */
export function regressions(baseline: RunScores, candidate: RunScores, metric: string): { id: string; drop: number }[] {
  // TODO: ids where the candidate scores lower, as { id, drop }, largest drop first, then by id.
  throw new Error("Not implemented: regressions");
}
