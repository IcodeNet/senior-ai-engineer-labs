/** One retrieved passage the answer may cite, by the id the prompt gave it (E1, E2, …). */
export interface Passage {
  id: string;
  text: string;
}
export interface Claim {
  text: string;
  citations: string[];
}
export type ClaimStatus = "supported" | "unsupported" | "uncited" | "unknown-citation";

const STOP = new Set("a an and are as at be by can do does for from has have how i if in into is it its may of on or our so that the their them then there these this to was we were what when which will with you your".split(" "));

/** Split an answer into sentence-level claims, each with the [E1]-style citations it carries. */
export function splitClaims(answer: string): Claim[] {
  // TODO: split on whitespace after . ! or ?; per sentence collect distinct [E<n>] ids, remove them (and the space before) from
  // TODO: the text, trim, and drop empty sentences.
  throw new Error("Not implemented: splitClaims");
}

/** Numbers as written, without thousands separators: 20,000 → 20000; 39.9% → 39.9%. */
export function numbersIn(text: string): string[] {
  // TODO: match \d+(?:[.,]\d+)*%? and remove thousands-separator commas (a comma followed by exactly three digits).
  throw new Error("Not implemented: numbersIn");
}

/** Lower-case content words: no stop words, no single letters. */
export function contentWords(text: string): string[] {
  // TODO: lower-case letter/digit runs, without STOP words, single characters or anything starting with a digit.
  throw new Error("Not implemented: contentWords");
}

/**
 * A deterministic support check for one claim: it must cite known passages, every number in it must appear in them,
 * and at least `minOverlap` of its content words must appear in them.
 */
export function checkClaim(claim: Claim, passages: Passage[], minOverlap = 0.6): ClaimStatus {
  // TODO: no citations → uncited; an id not in passages → unknown-citation; a number not in the cited text → unsupported;
  // TODO: otherwise supported when at least minOverlap of the claim's content words appear in the cited text (no words: supported).
  throw new Error("Not implemented: checkClaim");
}

/** Citation fidelity: the share of claims supported by the passages they cite. An answer with no claims scores 0. */
export interface FidelityResult {
  claims: (Claim & { status: ClaimStatus })[];
  fidelity: number;
  grounded: boolean;
}

export function citationFidelity(answer: string, passages: Passage[], minOverlap = 0.6): FidelityResult {
  // TODO: status for every claim; fidelity = supported / claims (0 with no claims); grounded = at least one claim and all supported.
  throw new Error("Not implemented: citationFidelity");
}

// LLM-as-judge. The model is injected, so the harness is tested with deterministic fakes.

export type Model = (prompt: string) => Promise<string>;
export type JudgeMetric = "groundedness" | "relevance";
export interface JudgeInput {
  query: string;
  response: string;
  context?: string;
}
/** The pass mark on a 1–5 scale, as Foundry's built-in quality evaluators use by default. */
export const PASS_THRESHOLD = 3;

const RUBRIC: Record<JudgeMetric, string> = {
  groundedness: "Score 1-5 how fully every statement in the RESPONSE is supported by the CONTEXT. Ignore whether it answers the QUERY.",
  relevance: "Score 1-5 how directly and completely the RESPONSE answers the QUERY. Ignore whether it is supported by any context.",
};

/** A judge prompt with one metric's rubric, the inputs labelled, and a strict JSON output format. */
export function judgePrompt(metric: JudgeMetric, input: JudgeInput): string {
  // TODO: refuse groundedness without context. Lines: METRIC: <metric>, the RUBRIC, the length line, the JSON format line,
  // TODO: QUERY: …, CONTEXT: … (groundedness only), RESPONSE: …
  throw new Error("Not implemented: judgePrompt");
}

/** Read the score from a judge reply. Anything but an integer from 1 to 5 in a JSON object is an error, not a guess. */
export function parseScore(output: string): number {
  // TODO: take the first {...} in the output, JSON.parse it, and require an integer score from 1 to 5; else throw "unparseable judge output".
  throw new Error("Not implemented: parseScore");
}

export async function judge(model: Model, metric: JudgeMetric, input: JudgeInput): Promise<{ score: number; pass: boolean }> {
  // TODO: prompt the model with judgePrompt, parse the score, and pass when score >= PASS_THRESHOLD.
  throw new Error("Not implemented: judge");
}

/**
 * Pairwise preference with both orders. A judge that prefers whichever answer comes first gives inconsistent verdicts,
 * and the result is a tie instead of a false win.
 */
export async function pairwise(model: Model, query: string, a: string, b: string): Promise<"A" | "B" | "tie"> {
  // TODO: ask "FIRST or SECOND" for (a, b) and again for (b, a); A only if a wins both times, B only if b does, else tie.
  // TODO: Any reply other than FIRST or SECOND (trimmed, upper-cased) is an "unparseable pairwise output" error.
  throw new Error("Not implemented: pairwise");
}

/** Score the same response with and without irrelevant padding: a higher padded score is verbosity bias. */
export async function verbosityProbe(model: Model, metric: JudgeMetric, input: JudgeInput, padding: string): Promise<{ plain: number; padded: number; biased: boolean }> {
  // TODO: judge the input, then the same input with padding appended to the response after a space; biased when padded > plain.
  throw new Error("Not implemented: verbosityProbe");
}

/** A small seeded generator (mulberry32), so the bootstrap gives the same interval on every run. Provided. */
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

/** Percentile bootstrap confidence interval for the mean of per-question scores. */
export function bootstrapMeanCI(values: number[], options: { iterations?: number; seed?: number; confidence?: number } = {}): { mean: number; low: number; high: number } {
  // TODO: at least 2 values, iterations an integer >= 100, confidence in (0, 1). Resample n values with replacement from
  // TODO: mulberry32(seed) per iteration, sort the means, and take the percentiles at (1-confidence)/2 and 1-(1-confidence)/2
  // TODO: (index floor(q * iterations), clamped). Return { mean, low, high }.
  throw new Error("Not implemented: bootstrapMeanCI");
}
