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
  // TODO: minRerankerScore must be within 0-4 (RangeError); no hits → "no-results"; a top hit without a reranker score is an error
  // TODO: ("semantic ranker"); a top score below the minimum → "low-relevance"; otherwise null.
  throw new Error("Not implemented: shouldAbstain");
}

export function abstention(reason: AbstainReason): Abstention {
  // TODO: { answer: IDK, citations: [], abstained: true, reason }.
  throw new Error("Not implemented: abstention");
}

/** True when the model's text is the abstention sentence (allowing for case, curly quotes and trailing space). */
export function isModelAbstention(text: string): boolean {
  // TODO: compare with IDK after turning curly apostrophes into ', trimming and lower-casing both sides.
  throw new Error("Not implemented: isModelAbstention");
}

export type Model = (prompt: string) => Promise<string>;
export type Outcome = Abstention | { answer: string; abstained: false };

/** Abstain without calling the model when retrieval says so; otherwise call it once and respect its own abstention. */
export async function answerOrAbstain(question: string, hits: Hit[], model: Model, policy: Policy = DEFAULT_POLICY): Promise<Outcome> {
  // TODO: abstain without calling the model when shouldAbstain gives a reason; otherwise call it once with the question and
  // TODO: "[S1] <chunk>" lines; a reply that is the abstention sentence becomes abstention("model-abstained").
  throw new Error("Not implemented: answerOrAbstain");
}

/** How well a system abstains, from labelled questions: answerable or not, and whether it abstained. */
export function abstentionMetrics(results: { answerable: boolean; abstained: boolean }[]): { abstentionRecall: number; abstentionPrecision: number; overRefusal: number } {
  // TODO: abstentionRecall = abstained unanswerable / unanswerable (1 if none); abstentionPrecision = abstained unanswerable /
  // TODO: abstained (1 if none); overRefusal = abstained answerable / answerable (0 if none).
  throw new Error("Not implemented: abstentionMetrics");
}
