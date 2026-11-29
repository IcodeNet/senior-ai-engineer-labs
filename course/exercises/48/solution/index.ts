/** A governed hit with the semantic ranker's 0–4 score when the query used it (step 32), or null. */
export interface Hit {
  id: string;
  sourceUri: string;
  chunk: string;
  rerankerScore: number | null;
}
export type AbstainReason = "no-results" | "low-relevance" | "model-abstained";
export interface Policy {
  /** The top hit's reranker score must reach this (0–4; 2 is "somewhat relevant"). */
  minRerankerScore: number;
}
export const DEFAULT_POLICY: Policy = { minRerankerScore: 2 };

/** The one sentence the API returns when it does not answer. The prompt asks the model for exactly this text. */
export const IDK = "I don't know based on Northbank's approved answers.";

export interface Abstention {
  answer: typeof IDK;
  citations: [];
  abstained: true;
  reason: AbstainReason;
}

/** Decide before any model call: nothing retrieved, or nothing relevant enough, means abstain. */
export function shouldAbstain(hits: Hit[], policy: Policy = DEFAULT_POLICY): AbstainReason | null {
  if (!(policy.minRerankerScore >= 0 && policy.minRerankerScore <= 4)) throw new RangeError("minRerankerScore runs from 0 to 4");
  if (hits.length === 0) return "no-results";
  const top = hits[0].rerankerScore;
  if (top === null) throw new Error("the abstention policy needs reranker scores: query with the semantic ranker");
  return top < policy.minRerankerScore ? "low-relevance" : null;
}

export function abstention(reason: AbstainReason): Abstention {
  return { answer: IDK, citations: [], abstained: true, reason };
}

/** True when the model's text is the abstention sentence (allowing for case, curly quotes and trailing space). */
export function isModelAbstention(text: string): boolean {
  const norm = (s: string) => s.replace(/[‘’]/g, "'").trim().toLowerCase();
  return norm(text) === norm(IDK);
}

export type Model = (prompt: string) => Promise<string>;
export type Outcome = Abstention | { answer: string; abstained: false };

/** Abstain without calling the model when retrieval says so; otherwise call it once and respect its own abstention. */
export async function answerOrAbstain(question: string, hits: Hit[], model: Model, policy: Policy = DEFAULT_POLICY): Promise<Outcome> {
  const reason = shouldAbstain(hits, policy);
  if (reason) return abstention(reason);
  const text = await model(`${question}\n\n${hits.map((h, i) => `[S${i + 1}] ${h.chunk}`).join("\n")}`);
  if (isModelAbstention(text)) return abstention("model-abstained");
  return { answer: text, abstained: false };
}

/** How well a system abstains, from labelled questions: answerable or not, and whether it abstained. */
export function abstentionMetrics(results: { answerable: boolean; abstained: boolean }[]): { abstentionRecall: number; abstentionPrecision: number; overRefusal: number } {
  const count = (f: (r: { answerable: boolean; abstained: boolean }) => boolean) => results.filter(f).length;
  const unanswerable = count((r) => !r.answerable);
  const answerable = count((r) => r.answerable);
  const abstained = count((r) => r.abstained);
  const correct = count((r) => !r.answerable && r.abstained);
  return {
    /** Of the questions it should not answer, the share it declined. Low means confident answers without evidence. */
    abstentionRecall: unanswerable ? correct / unanswerable : 1,
    /** Of its abstentions, the share that were right. Low means it refuses questions it could answer. */
    abstentionPrecision: abstained ? correct / abstained : 1,
    /** Answerable questions it refused. */
    overRefusal: answerable ? count((r) => r.answerable && r.abstained) / answerable : 0,
  };
}
