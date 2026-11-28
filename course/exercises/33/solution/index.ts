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
  const slug = keyOrUri.split("#")[0].split("/").filter(Boolean).pop();
  if (!slug) throw new RangeError(`no slug in ${JSON.stringify(keyOrUri)}`);
  return slug;
}

/** 1 / rank of the first relevant result within the top k, or 0 when none is there. */
export function reciprocalRankAtK(ranked: string[], relevant: string[], k = 5): number {
  if (!Number.isInteger(k) || k < 1) throw new RangeError(`k must be a positive integer, got ${k}`);
  if (relevant.length === 0) throw new RangeError("a labelled question needs at least one relevant answer");
  const i = ranked.slice(0, k).findIndex((id) => relevant.includes(id));
  return i === -1 ? 0 : 1 / (i + 1);
}

/** The four modes from offline fixtures: BM25 and vector as given, hybrid by RRF of both, then semantic reranking. */
export function fixtureRankings(run: FixtureRun): Record<Mode, string[]> {
  const hybrid = rrf([run.bm25, run.vector]);
  return {
    bm25: run.bm25.map(slugOf),
    vector: run.vector.map(slugOf),
    hybrid: hybrid.map(slugOf),
    "hybrid+semantic": rerank(hybrid, run.reranker).map(slugOf),
  };
}

/** Score every mode on the same labelled questions with MRR@k. Results keep the order of MODES. */
export function bakeOff(questions: LabelledQuestion[], rankings: Rankings, k = 5): BakeOff {
  if (questions.length === 0) throw new RangeError("the bake-off needs at least one labelled question");
  const results = MODES.map((mode) => {
    const rr = questions.map((q) => {
      const ranked = rankings[q.id]?.[mode];
      if (!ranked) throw new Error(`no ${mode} results for ${q.id}`);
      return reciprocalRankAtK(ranked, q.relevant, k);
    });
    return {
      mode,
      mrr: rr.reduce((a, b) => a + b, 0) / rr.length,
      found: rr.filter((r) => r > 0).length,
      firstRelevant: rr.map((r) => (r > 0 ? Math.round(1 / r) : null)),
    };
  });
  return { k, questions: questions.length, results };
}

/** The best mode by MRR; ties go to the simpler (earlier) mode, because it costs less to run. */
export function winner(result: BakeOff): Mode {
  return result.results.reduce((best, r) => (r.mrr > best.mrr + 1e-12 ? r : best)).mode;
}

/** A Markdown table of the bake-off, MRR to three decimals. */
export function bakeOffTable(result: BakeOff): string {
  const rows = result.results.map((r) => `| ${r.mode} | ${r.mrr.toFixed(3)} | ${r.found}/${result.questions} |`);
  return [`| Mode | MRR@${result.k} | Found in top ${result.k} |`, "|---|---|---|", ...rows].join("\n");
}

/**
 * The four modes against the live index: one embedding per question, then one governed request per mode.
 * Every hit is checked: a result that is not approved stops the run.
 */
export async function liveRankings(http: Http, env: Pick<AzureEnv, "searchEndpoint" | "openaiEndpoint" | "embeddingDeployment" | "dimensions">, index: string, questions: LabelledQuestion[], asOf: string, k = 5): Promise<Rankings> {
  const vectors = await embedTexts(http, env, questions.map((q) => q.question));
  const rankings: Rankings = {};
  for (const [i, q] of questions.entries()) {
    const bodies: Record<Mode, unknown> = {
      bm25: requests.bm25(q.question, asOf, k),
      vector: requests.vector(vectors[i], asOf, k),
      hybrid: requests.hybrid(q.question, vectors[i], asOf, k),
      "hybrid+semantic": requests.semanticHybrid(q.question, vectors[i], asOf, k),
    };
    const row = {} as Record<Mode, string[]>;
    for (const mode of MODES) {
      const hits = await search(http, env.searchEndpoint, index, bodies[mode]);
      const leaked = hits.find((h) => h.status !== "approved");
      if (leaked) throw new Error(`governance breach: ${mode} returned ${leaked.sourceUri} with status ${leaked.status}`);
      row[mode] = hits.map((h) => slugOf(h.sourceUri));
    }
    rankings[q.id] = row;
  }
  return rankings;
}
