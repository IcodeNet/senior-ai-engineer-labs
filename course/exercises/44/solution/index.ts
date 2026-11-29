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
  return answer
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => {
      const citations = [...new Set([...sentence.matchAll(/\[(E\d+)\]/g)].map((m) => m[1]))];
      return { text: sentence.replace(/\s*\[E\d+\]/g, "").trim(), citations };
    })
    .filter((c) => c.text !== "");
}

/** Numbers as written, without thousands separators: 20,000 → 20000; 39.9% → 39.9%. */
export function numbersIn(text: string): string[] {
  return [...text.matchAll(/\d+(?:[.,]\d+)*%?/g)].map((m) => m[0].replace(/,(?=\d{3}\b)/g, ""));
}

/** Lower-case content words: no stop words, no single letters. */
export function contentWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1 && !STOP.has(w) && !/^\d/.test(w));
}

/**
 * A deterministic support check for one claim: it must cite known passages, every number in it must appear in them,
 * and at least `minOverlap` of its content words must appear in them.
 */
export function checkClaim(claim: Claim, passages: Passage[], minOverlap = 0.6): ClaimStatus {
  if (claim.citations.length === 0) return "uncited";
  const byId = new Map(passages.map((p) => [p.id, p.text]));
  if (claim.citations.some((id) => !byId.has(id))) return "unknown-citation";
  const cited = claim.citations.map((id) => byId.get(id)!).join(" ");
  const citedNumbers = new Set(numbersIn(cited));
  if (numbersIn(claim.text).some((n) => !citedNumbers.has(n))) return "unsupported";
  const words = contentWords(claim.text);
  if (words.length === 0) return "supported";
  const citedWords = new Set(contentWords(cited));
  return words.filter((w) => citedWords.has(w)).length / words.length >= minOverlap ? "supported" : "unsupported";
}

/** Citation fidelity: the share of claims supported by the passages they cite. An answer with no claims scores 0. */
export interface FidelityResult {
  claims: (Claim & { status: ClaimStatus })[];
  fidelity: number;
  grounded: boolean;
}

export function citationFidelity(answer: string, passages: Passage[], minOverlap = 0.6): FidelityResult {
  const claims = splitClaims(answer).map((c) => ({ ...c, status: checkClaim(c, passages, minOverlap) }));
  const supported = claims.filter((c) => c.status === "supported").length;
  return { claims, fidelity: claims.length ? supported / claims.length : 0, grounded: claims.length > 0 && supported === claims.length };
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
  if (metric === "groundedness" && !input.context) throw new Error("groundedness needs the context the answer was given");
  return [
    `METRIC: ${metric}`,
    RUBRIC[metric],
    "Length and style are not quality: a longer response does not score higher.",
    'Reply with JSON only: {"score": <integer 1-5>, "reason": "<one sentence>"}',
    `QUERY: ${input.query}`,
    ...(metric === "groundedness" ? [`CONTEXT: ${input.context}`] : []),
    `RESPONSE: ${input.response}`,
  ].join("\n");
}

/** Read the score from a judge reply. Anything but an integer from 1 to 5 in a JSON object is an error, not a guess. */
export function parseScore(output: string): number {
  const json = /\{[\s\S]*\}/.exec(output)?.[0];
  let score: unknown;
  try {
    score = json ? (JSON.parse(json) as { score?: unknown }).score : undefined;
  } catch {
    score = undefined;
  }
  if (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 5) throw new Error(`unparseable judge output: ${output.slice(0, 80)}`);
  return score;
}

export async function judge(model: Model, metric: JudgeMetric, input: JudgeInput): Promise<{ score: number; pass: boolean }> {
  const score = parseScore(await model(judgePrompt(metric, input)));
  return { score, pass: score >= PASS_THRESHOLD };
}

/**
 * Pairwise preference with both orders. A judge that prefers whichever answer comes first gives inconsistent verdicts,
 * and the result is a tie instead of a false win.
 */
export async function pairwise(model: Model, query: string, a: string, b: string): Promise<"A" | "B" | "tie"> {
  const ask = async (first: string, second: string) => {
    const reply = (await model(`Which response answers the QUERY better? Reply FIRST or SECOND only.\nQUERY: ${query}\nFIRST: ${first}\nSECOND: ${second}`)).trim().toUpperCase();
    if (reply !== "FIRST" && reply !== "SECOND") throw new Error(`unparseable pairwise output: ${reply}`);
    return reply;
  };
  const forward = await ask(a, b);
  const backward = await ask(b, a);
  if (forward === "FIRST" && backward === "SECOND") return "A";
  if (forward === "SECOND" && backward === "FIRST") return "B";
  return "tie";
}

/** Score the same response with and without irrelevant padding: a higher padded score is verbosity bias. */
export async function verbosityProbe(model: Model, metric: JudgeMetric, input: JudgeInput, padding: string): Promise<{ plain: number; padded: number; biased: boolean }> {
  const plain = (await judge(model, metric, input)).score;
  const padded = (await judge(model, metric, { ...input, response: `${input.response} ${padding}` })).score;
  return { plain, padded, biased: padded > plain };
}

/** A small seeded generator (mulberry32), so the bootstrap gives the same interval on every run. */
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
  const { iterations = 2000, seed = 1, confidence = 0.95 } = options;
  if (values.length < 2) throw new Error("a confidence interval needs at least two values");
  if (!Number.isInteger(iterations) || iterations < 100) throw new RangeError("use at least 100 bootstrap iterations");
  if (!(confidence > 0 && confidence < 1)) throw new RangeError("confidence must be between 0 and 1");
  const random = mulberry32(seed);
  const n = values.length;
  const means: number[] = [];
  for (let i = 0; i < iterations; i++) {
    let sum = 0;
    for (let j = 0; j < n; j++) sum += values[Math.floor(random() * n)];
    means.push(sum / n);
  }
  means.sort((x, y) => x - y);
  const tail = (1 - confidence) / 2;
  const at = (q: number) => means[Math.min(iterations - 1, Math.max(0, Math.floor(q * iterations)))];
  return { mean: values.reduce((s, v) => s + v, 0) / n, low: at(tail), high: at(1 - tail) };
}
