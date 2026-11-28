// The labelled Northbank question set and offline fixtures for the bake-off. You do not need to change this file.
//
// Each question lists the FAQ answers (by slug, the last part of the sourceUri) that answer it. The fixtures hold, per
// question, a BM25 top 5 and a vector top 5 of governed chunk keys ("<slug>#<chunk>"), and the score a semantic ranker
// gives each candidate (0–4). They are synthetic: shaped like service results, written to show the typical failure of
// each mode (exact codes and numbers for vectors, paraphrases for BM25). The live test replaces them with real results.

export type QuestionKind = "exact" | "paraphrase" | "question";

export interface LabelledQuestion {
  id: string;
  question: string;
  kind: QuestionKind;
  /** Slugs of every approved, in-date FAQ answer that answers the question. */
  relevant: string[];
}

export interface FixtureRun {
  bm25: string[];
  vector: string[];
  /** Semantic ranker score for every candidate the two lists contain. */
  reranker: Record<string, number>;
}

export const QUESTIONS: LabelledQuestion[] = [
  { id: "q01", question: "What number do I call to report a stolen card?", kind: "exact", relevant: ["card-lost-or-stolen"] },
  { id: "q02", question: "Am I charged if a payment would take me over my overdraft limit?", kind: "paraphrase", relevant: ["overdraft-fees"] },
  { id: "q03", question: "My card has gone missing, what should I do?", kind: "paraphrase", relevant: ["card-lost-or-stolen"] },
  { id: "q04", question: "How much can I put into ISAs this tax year?", kind: "question", relevant: ["isa-allowance"] },
  { id: "q05", question: "What does it cost to send dollars to the US?", kind: "paraphrase", relevant: ["international-payments"] },
  { id: "q06", question: "Can I pay off my mortgage early without a penalty?", kind: "question", relevant: ["mortgage-overpayments"] },
  { id: "q07", question: "refund dispute 120 days", kind: "exact", relevant: ["chargeback-disputes"] },
  { id: "q08", question: "What is the overdraft interest rate EAR?", kind: "exact", relevant: ["overdraft-fees"] },
  { id: "q09", question: "Is a euro transfer to Spain free?", kind: "paraphrase", relevant: ["international-payments"] },
  { id: "q10", question: "Can I get my money back for an online order that never arrived?", kind: "paraphrase", relevant: ["chargeback-disputes"] },
];

const OD0 = "overdraft-fees#0";
const OD1 = "overdraft-fees#1";
const CARD0 = "card-lost-or-stolen#0";
const CARD1 = "card-lost-or-stolen#1";
const INT0 = "international-payments#0";
const INT1 = "international-payments#1";
const ISA = "isa-allowance#0";
const MORT = "mortgage-overpayments#0";
const DISP = "chargeback-disputes#0";

export const FIXTURES: Record<string, FixtureRun> = {
  q01: {
    bm25: [CARD1, CARD0, DISP, OD1, INT0],
    vector: [INT1, MORT, CARD1, ISA, OD0],
    reranker: { [CARD1]: 3.7, [CARD0]: 2.4, [DISP]: 0.6, [OD1]: 0.3, [INT0]: 0.2, [INT1]: 0.4, [MORT]: 0.1, [ISA]: 0.1, [OD0]: 0.2 },
  },
  q02: {
    bm25: [DISP, INT1, OD1, OD0, CARD0],
    vector: [OD1, OD0, INT1, DISP, MORT],
    reranker: { [DISP]: 0.9, [INT1]: 0.7, [OD1]: 3.8, [OD0]: 2.6, [CARD0]: 0.2, [MORT]: 0.3 },
  },
  q03: {
    bm25: [DISP, INT0, CARD0, CARD1, MORT],
    vector: [CARD0, CARD1, DISP, OD1, ISA],
    reranker: { [DISP]: 1.1, [INT0]: 0.2, [CARD0]: 3.6, [CARD1]: 3.1, [MORT]: 0.1, [OD1]: 0.3, [ISA]: 0.1 },
  },
  q04: {
    bm25: [ISA, MORT, OD0, INT1, DISP],
    vector: [ISA, MORT, INT0, OD0, CARD0],
    reranker: { [ISA]: 3.5, [MORT]: 1.4, [OD0]: 0.3, [INT1]: 0.2, [DISP]: 0.1, [INT0]: 0.2, [CARD0]: 0.1 },
  },
  q05: {
    bm25: [OD0, MORT, INT1, CARD1, ISA],
    vector: [INT0, INT1, OD0, DISP, MORT],
    reranker: { [OD0]: 0.4, [MORT]: 0.2, [INT1]: 3.4, [CARD1]: 0.1, [ISA]: 0.1, [INT0]: 2.2, [DISP]: 0.3 },
  },
  q06: {
    bm25: [MORT, OD0, ISA, INT1, DISP],
    vector: [OD0, MORT, ISA, OD1, INT1],
    reranker: { [MORT]: 3.6, [OD0]: 0.8, [ISA]: 0.7, [INT1]: 0.1, [DISP]: 0.1, [OD1]: 0.5 },
  },
  q07: {
    bm25: [DISP, CARD1, INT0, OD1, MORT],
    vector: [CARD0, INT0, DISP, CARD1, OD1],
    reranker: { [DISP]: 3.3, [CARD1]: 0.9, [INT0]: 0.2, [OD1]: 0.4, [MORT]: 0.1, [CARD0]: 0.8 },
  },
  q08: {
    bm25: [OD0, OD1, ISA, INT1, MORT],
    vector: [ISA, OD0, MORT, OD1, INT1],
    reranker: { [OD0]: 3.9, [OD1]: 2.2, [ISA]: 1.0, [INT1]: 0.2, [MORT]: 0.6 },
  },
  q09: {
    bm25: [CARD0, INT0, OD1, ISA, MORT],
    vector: [INT0, INT1, DISP, OD1, CARD1],
    reranker: { [CARD0]: 0.2, [INT0]: 3.7, [OD1]: 0.2, [ISA]: 0.1, [MORT]: 0.1, [INT1]: 2.0, [DISP]: 0.3, [CARD1]: 0.1 },
  },
  q10: {
    bm25: [OD1, INT0, CARD0, MORT, ISA],
    vector: [CARD1, OD1, INT1, CARD0, MORT],
    reranker: { [OD1]: 1.2, [INT0]: 0.4, [CARD0]: 0.9, [MORT]: 0.2, [ISA]: 0.1, [CARD1]: 1.0, [INT1]: 0.6 },
  },
};
