/** Graded relevance labels for one question: document id → grade (0 not relevant, 1 partly, 2 relevant, 3 the answer). */
export type Grades = Record<string, number>;

function checkK(k: number): void {
  if (!Number.isInteger(k) || k < 1) throw new RangeError("k must be a positive integer");
}
/** The first k distinct ids: a result list that repeats a document must not count it twice. */
export function topK(retrieved: string[], k: number): string[] {
  checkK(k);
  return [...new Set(retrieved)].slice(0, k);
}
function relevantSet(relevant: string[] | Grades): Set<string> {
  return new Set(Array.isArray(relevant) ? relevant : Object.keys(relevant).filter((id) => relevant[id] > 0));
}

/** Precision@k: relevant results in the top k, divided by k (a short list is not rewarded for being short). */
export function precisionAtK(retrieved: string[], relevant: string[] | Grades, k: number): number {
  const want = relevantSet(relevant);
  return topK(retrieved, k).filter((id) => want.has(id)).length / k;
}

/** Recall@k: the share of all relevant documents found in the top k. It needs every relevant document labelled. */
export function recallAtK(retrieved: string[], relevant: string[] | Grades, k: number): number {
  const want = relevantSet(relevant);
  if (want.size === 0) throw new Error("recall needs labelled ground truth: no relevant documents are labelled");
  return topK(retrieved, k).filter((id) => want.has(id)).length / want.size;
}

/** Reciprocal rank within k: 1 / rank of the first relevant result, or 0 when none is in the top k. */
export function reciprocalRank(retrieved: string[], relevant: string[] | Grades, k: number): number {
  const want = relevantSet(relevant);
  const rank = topK(retrieved, k).findIndex((id) => want.has(id));
  return rank === -1 ? 0 : 1 / (rank + 1);
}

/** Discounted cumulative gain with exponential gain: sum of (2^grade − 1) / log2(position + 1), positions from 1. */
export function dcg(grades: number[], k: number): number {
  checkK(k);
  return grades.slice(0, k).reduce((sum, g, i) => {
    if (!Number.isFinite(g) || g < 0) throw new RangeError("grades must be non-negative numbers");
    return sum + (2 ** g - 1) / Math.log2(i + 2);
  }, 0);
}

/** NDCG@k: DCG of the ranking divided by DCG of the ideal ranking of every labelled document. Unlabelled ids grade 0. */
export function ndcgAtK(retrieved: string[], grades: Grades, k: number): number {
  const ideal = dcg(Object.values(grades).sort((a, b) => b - a), k);
  if (ideal === 0) throw new Error("NDCG needs at least one document with a grade above 0");
  return dcg(topK(retrieved, k).map((id) => grades[id] ?? 0), k) / ideal;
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
  if (questions.length === 0) throw new Error("no questions to evaluate");
  const perQuestion: Record<string, Metrics> = {};
  for (const q of questions) {
    const retrieved = run[q.id];
    if (!retrieved) throw new Error(`the run has no result for ${q.id}`);
    perQuestion[q.id] = { precision: precisionAtK(retrieved, q.grades, k), recall: recallAtK(retrieved, q.grades, k), mrr: reciprocalRank(retrieved, q.grades, k), ndcg: ndcgAtK(retrieved, q.grades, k) };
  }
  const rows = Object.values(perQuestion);
  const avg = (key: keyof Metrics) => rows.reduce((s, r) => s + r[key], 0) / rows.length;
  return { perQuestion, mean: { precision: avg("precision"), recall: avg("recall"), mrr: avg("mrr"), ndcg: avg("ndcg") } };
}
