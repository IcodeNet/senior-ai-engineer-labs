// Retrieval building blocks from steps 27, 31 and 32, ready to use. You do not need to change this file.
import { SEARCH_API, azureMessage, type AzureEnv, type Http } from "./azure.ts";
import { governanceFilter, type IndexDefinition, type SearchDocument } from "./northbank.ts";

export const RRF_K = 60;
export const RERANK_WINDOW = 50;
export const SEMANTIC_CONFIG = "northbank-semantic";
const SELECT = "id,title,chunk,sourceUri,status";

/** Reciprocal Rank Fusion (step 31): ids best first, fused by the sum of 1 / (60 + rank); ties by best rank, then id. */
export function rrf(rankings: string[][], k = RRF_K): string[] {
  const scores = new Map<string, { score: number; best: number }>();
  for (const ids of rankings)
    [...new Set(ids)].forEach((id, i) => {
      const entry = scores.get(id) ?? { score: 0, best: Infinity };
      entry.score += 1 / (k + i + 1);
      entry.best = Math.min(entry.best, i + 1);
      scores.set(id, entry);
    });
  return [...scores.entries()].sort(([a, x], [b, y]) => y.score - x.score || x.best - y.best || a.localeCompare(b)).map(([id]) => id);
}

/** The reranking stage (step 32): the first 50 candidates, ordered by reranker score, then by initial rank. */
export function rerank(candidates: string[], scores: Record<string, number>, window = RERANK_WINDOW): string[] {
  return candidates
    .slice(0, window)
    .map((id, i) => {
      const s = scores[id];
      if (typeof s !== "number" || !(s >= 0 && s <= 4)) throw new RangeError(`candidate ${id} needs a reranker score from 0 to 4`);
      return { id, s, i };
    })
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((c) => c.id);
}

/** The four retrieval modes of the bake-off as governed REST requests. */
export const requests = {
  bm25: (question: string, asOf: string, top = 5) => ({ search: question, searchFields: "title,chunk", filter: governanceFilter(asOf), select: SELECT, top }),
  vector: (vector: number[], asOf: string, top = 5) => ({ vectorQueries: [{ kind: "vector", vector, fields: "contentVector", k: top }], filter: governanceFilter(asOf), select: SELECT, top }),
  hybrid: (question: string, vector: number[], asOf: string, top = 5) => ({
    search: question,
    searchFields: "title,chunk",
    vectorQueries: [{ kind: "vector", vector, fields: "contentVector", k: RERANK_WINDOW }],
    filter: governanceFilter(asOf),
    select: SELECT,
    top,
  }),
  semanticHybrid: (question: string, vector: number[], asOf: string, top = 5) => ({
    search: question,
    queryType: "semantic",
    semanticConfiguration: SEMANTIC_CONFIG,
    vectorQueries: [{ kind: "vector", vector, fields: "contentVector", k: RERANK_WINDOW }],
    filter: governanceFilter(asOf),
    select: SELECT,
    top,
  }),
};

export interface Hit {
  id: string;
  sourceUri: string;
  status: string;
}

export async function search(http: Http, endpoint: string, index: string, body: unknown): Promise<Hit[]> {
  const response = await http({ method: "POST", url: `${endpoint}/indexes/${encodeURIComponent(index)}/docs/search?api-version=${SEARCH_API}`, body, audience: "search" });
  if (response.status !== 200) throw new Error(`search failed: ${response.status} ${azureMessage(response)}`.trim());
  return response.body.value.map((d: Record<string, any>) => ({ id: d.id, sourceUri: d.sourceUri, status: d.status }));
}

/** Embed texts with the Azure OpenAI deployment (step 27), in input order, checking count and dimensions. */
export async function embedTexts(http: Http, env: Pick<AzureEnv, "openaiEndpoint" | "embeddingDeployment" | "dimensions">, texts: string[], batchSize = 16): Promise<number[][]> {
  const vectors: number[][] = [];
  const base = env.openaiEndpoint.endsWith("/") ? env.openaiEndpoint : `${env.openaiEndpoint}/`;
  for (let i = 0; i < texts.length; i += batchSize) {
    const input = texts.slice(i, i + batchSize);
    const response = await http({ method: "POST", url: `${base}openai/v1/embeddings`, body: { model: env.embeddingDeployment, input }, audience: "openai" });
    if (response.status !== 200) throw new Error(`embedding failed: ${response.status} ${azureMessage(response)}`.trim());
    const data = [...(response.body.data as { index: number; embedding: number[] }[])].sort((a, b) => a.index - b.index);
    if (data.length !== input.length) throw new Error(`embedding returned ${data.length} vectors for ${input.length} inputs`);
    for (const d of data) {
      if (d.embedding.length !== env.dimensions) throw new Error(`embedding has ${d.embedding.length} dimensions, index expects ${env.dimensions}`);
      vectors.push(d.embedding);
    }
  }
  return vectors;
}

/** Merge only the vector into existing documents (step 27). */
export function vectorMergeActions(documents: SearchDocument[], vectors: number[][]) {
  return documents.map((d, i) => ({ "@search.action": "merge" as const, id: d.id, contentVector: vectors[i] }));
}

/** Add the Northbank semantic configuration to an index read from the service (step 32), dropping @odata metadata. */
export function withSemantic(index: IndexDefinition & { semantic?: { configurations: { name: string }[] } }) {
  const copy = Object.fromEntries(Object.entries(structuredClone(index)).filter(([key]) => !key.startsWith("@odata"))) as typeof index;
  const others = (copy.semantic?.configurations ?? []).filter((c) => c.name !== SEMANTIC_CONFIG);
  const config = { name: SEMANTIC_CONFIG, prioritizedFields: { titleField: { fieldName: "title" }, prioritizedContentFields: [{ fieldName: "chunk" }], prioritizedKeywordsFields: [] } };
  return { ...copy, semantic: { defaultConfiguration: SEMANTIC_CONFIG, configurations: [...others, config] } };
}
