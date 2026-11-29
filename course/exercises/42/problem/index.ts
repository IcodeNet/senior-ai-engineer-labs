/** Graded relevance labels for one question: document id → grade (0 not relevant, 1 partly, 2 relevant, 3 the answer). */
export type Grades = Record<string, number>;

function checkK(k: number): void {
  if (!Number.isInteger(k) || k < 1) throw new RangeError("k must be a positive integer");
}
/** The first k distinct ids: a result list that repeats a document must not count it twice. */
export function topK(retrieved: string[], k: number): string[] {
  // TODO: check k (a positive integer, else RangeError), then return the first k distinct ids.
  throw new Error("Not implemented: topK");
}
function relevantSet(relevant: string[] | Grades): Set<string> {
  return new Set(Array.isArray(relevant) ? relevant : Object.keys(relevant).filter((id) => relevant[id] > 0));
}

/** Precision@k: relevant results in the top k, divided by k (a short list is not rewarded for being short). */
export function precisionAtK(retrieved: string[], relevant: string[] | Grades, k: number): number {
  // TODO: relevant results in topK(retrieved, k), divided by k. A Grades object counts ids with a grade above 0.
  throw new Error("Not implemented: precisionAtK");
}

/** Recall@k: the share of all relevant documents found in the top k. It needs every relevant document labelled. */
export function recallAtK(retrieved: string[], relevant: string[] | Grades, k: number): number {
  // TODO: relevant results in the top k divided by the number of relevant documents; none labelled is an error.
  throw new Error("Not implemented: recallAtK");
}

/** Reciprocal rank within k: 1 / rank of the first relevant result, or 0 when none is in the top k. */
export function reciprocalRank(retrieved: string[], relevant: string[] | Grades, k: number): number {
  // TODO: 1 / (position of the first relevant id in the top k, from 1), or 0.
  throw new Error("Not implemented: reciprocalRank");
}

/** Discounted cumulative gain with exponential gain: sum of (2^grade − 1) / log2(position + 1), positions from 1. */
export function dcg(grades: number[], k: number): number {
  // TODO: sum over the first k grades of (2^g - 1) / log2(i + 2), i from 0; a negative or non-finite grade is a RangeError.
  throw new Error("Not implemented: dcg");
}

/** NDCG@k: DCG of the ranking divided by DCG of the ideal ranking of every labelled document. Unlabelled ids grade 0. */
export function ndcgAtK(retrieved: string[], grades: Grades, k: number): number {
  // TODO: DCG of the retrieved order (unlabelled ids grade 0) divided by DCG of all labelled grades sorted best first;
  // TODO: an ideal DCG of 0 is an error.
  throw new Error("Not implemented: ndcgAtK");
}

export interface Metrics {
  precision: number;
  recall: number;
  mrr: number;
  ndcg: number;
}
export interface Judged {
  id: string;
  grades: Grades;
}

/** Score a run (question id → ranked ids) against judged questions: per question, and the mean of each metric. */
export function evaluateRun(questions: Judged[], run: Record<string, string[]>, k = 5): { perQuestion: Record<string, Metrics>; mean: Metrics } {
  // TODO: every question needs a result in the run; compute the four metrics per question at k, then their means.
  throw new Error("Not implemented: evaluateRun");
}
