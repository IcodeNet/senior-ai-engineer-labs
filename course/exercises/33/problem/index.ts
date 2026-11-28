import type { AzureEnv, Http } from "./azure.ts";
import type { FixtureRun, LabelledQuestion } from "./bakeoff.ts";
import { embedTexts, requests, rerank, rrf, search } from "./retrieval.ts";

export const MODES = ["bm25", "vector", "hybrid", "hybrid+semantic"] as const;
export type Mode = (typeof MODES)[number];
/** Per question, each mode's ranked results as FAQ slugs, best first. */
export type Rankings = Record<string, Record<Mode, string[]>>;

export interface ModeResult {
  mode: Mode;
  /** Mean reciprocal rank at k over the question set. */
  mrr: number;
  /** Questions with a relevant answer anywhere in the top k. */
  found: number;
  /** Per question (in question order), the 1-based rank of the first relevant answer in the top k, or null. */
  firstRelevant: (number | null)[];
}
export interface BakeOff {
  k: number;
  questions: number;
  results: ModeResult[];
}

/** "overdraft-fees#1" and "https://support.northbank.example/faq/overdraft-fees" both give "overdraft-fees". */
export function slugOf(keyOrUri: string): string {
  // TODO: drop everything from "#", then take the last non-empty "/" segment; RangeError when there is none.
  throw new Error("Not implemented: slugOf");
}

/** 1 / rank of the first relevant result within the top k, or 0 when none is there. */
export function reciprocalRankAtK(ranked: string[], relevant: string[], k = 5): number {
  // TODO: validate k and relevant; 1 / (position of the first relevant id in the top k), or 0.
  throw new Error("Not implemented: reciprocalRankAtK");
}

/** The four modes from offline fixtures: BM25 and vector as given, hybrid by RRF of both, then semantic reranking. */
export function fixtureRankings(run: FixtureRun): Record<Mode, string[]> {
  // TODO: bm25 and vector as given; hybrid = rrf of both; hybrid+semantic = rerank(hybrid, run.reranker); map every list to slugs.
  throw new Error("Not implemented: fixtureRankings");
}

/** Score every mode on the same labelled questions with MRR@k. Results keep the order of MODES. */
export function bakeOff(questions: LabelledQuestion[], rankings: Rankings, k = 5): BakeOff {
  // TODO: for each mode in MODES order: reciprocal rank at k per question (error when results are missing), their mean,
  // how many are found (> 0), and the first relevant rank per question (or null).
  throw new Error("Not implemented: bakeOff");
}

/** The best mode by MRR; ties go to the simpler (earlier) mode, because it costs less to run. */
export function winner(result: BakeOff): Mode {
  // TODO: the mode with the highest MRR; on a tie keep the earlier (cheaper) mode.
  throw new Error("Not implemented: winner");
}

/** A Markdown table of the bake-off, MRR to three decimals. */
export function bakeOffTable(result: BakeOff): string {
  // TODO: header "| Mode | MRR@k | Found in top k |", separator "|---|---|---|", then one row per mode (MRR to 3 decimals, found/questions).
  throw new Error("Not implemented: bakeOffTable");
}

/**
 * The four modes against the live index: one embedding per question, then one governed request per mode.
 * Every hit is checked: a result that is not approved stops the run.
 */
export async function liveRankings(http: Http, env: Pick<AzureEnv, "searchEndpoint" | "openaiEndpoint" | "embeddingDeployment" | "dimensions">, index: string, questions: LabelledQuestion[], asOf: string, k = 5): Promise<Rankings> {
  // TODO: embed all questions in one call; per question send requests.bm25, vector, hybrid and semanticHybrid with search();
  // throw "governance breach: <mode> returned <sourceUri> with status <status>" for any hit that is not approved; map hits to slugs.
  throw new Error("Not implemented: liveRankings");
}
