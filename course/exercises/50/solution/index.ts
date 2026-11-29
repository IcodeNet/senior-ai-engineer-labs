import { SEARCH_API, azureMessage, type AzureEnv, type Http } from "./azure.ts";
import { withGovernance } from "./northbank.ts";
import { IDK, RESPONSE_FORMAT, buildAnswerMessages, checkAgainstEvidence, parseModelAnswer, selectEvidence, ungovernedHits, unsupportedClaims, unsupportedNumbers, type Hit, type Message } from "./pipeline.ts";

export type Reason = "no-results" | "ungoverned-results" | "low-relevance" | "model-abstained" | "invalid-model-output" | "unsupported-claims";
export interface Citation {
  label: string;
  title: string;
  sourceUri: string;
}
export interface AnswerResponse {
  answer: string;
  citations: Citation[];
  abstained: boolean;
  reason?: Reason;
}
export interface Deps {
  /** Governed retrieval for the question at the server's date (steps 36–37). */
  search: (question: string, asOf: string) => Promise<Hit[]>;
  /** One chat completion: messages in, the model's text out. */
  chat: (messages: Message[]) => Promise<string>;
  now: () => Date;
  minRerankerScore?: number;
  /** The signed-in user's groups from the validated token, when the index trims by group (step 37). */
  groups?: string[];
}

export const MAX_QUESTION = 500;

/** The question from a request body: a non-empty string of at most 500 characters, and nothing else. */
export function readQuestion(body: unknown): string {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new TypeError("the body must be a JSON object");
  const keys = Object.keys(body);
  if (keys.some((k) => k !== "question")) throw new TypeError(`unknown field: ${keys.find((k) => k !== "question")}`);
  const question = (body as { question?: unknown }).question;
  if (typeof question !== "string" || question.trim() === "") throw new TypeError("question is required");
  if (question.length > MAX_QUESTION) throw new TypeError(`question is longer than ${MAX_QUESTION} characters`);
  return question.trim();
}

const abstain = (reason: Reason): AnswerResponse => ({ answer: IDK, citations: [], abstained: true, reason });

/**
 * The answer pipeline: retrieve, re-check governance, decide to abstain, prompt with evidence, validate the reply, check
 * every claim against the evidence it cites, and return the answer with resolved citations. Every failed check is an abstention with a reason.
 */
export function createAnswerService(deps: Deps): (question: string) => Promise<AnswerResponse> {
  const minScore = deps.minRerankerScore ?? 2;
  return async (question) => {
    const asOf = deps.now().toISOString().slice(0, 10);
    const hits = await deps.search(question, asOf);
    if (hits.length === 0) return abstain("no-results");
    if (ungovernedHits(hits, asOf, deps.groups).length) return abstain("ungoverned-results");
    if ((hits[0].rerankerScore ?? -1) < minScore) return abstain("low-relevance");
    const { evidence } = selectEvidence(hits);
    const parsed = parseModelAnswer(await deps.chat(buildAnswerMessages(question, evidence)));
    if (!parsed.ok) return abstain("invalid-model-output");
    if (parsed.value.abstained) return abstain("model-abstained");
    const labels = evidence.map((e) => e.label);
    const byLabel = Object.fromEntries(evidence.map((e) => [e.label, e.chunk]));
    if (checkAgainstEvidence(parsed.value, labels).length || unsupportedNumbers(parsed.value, byLabel).length || unsupportedClaims(parsed.value.answer, byLabel).length)
      return abstain("unsupported-claims");
    const citations = parsed.value.citations.map((label) => {
      const e = evidence.find((x) => x.label === label)!;
      return { label, title: e.title, sourceUri: e.sourceUri };
    });
    return { answer: parsed.value.answer, citations, abstained: false };
  };
}

/** The HTTP contract: POST a JSON object with a question; 400 for a bad body; 502 without details when a dependency fails. */
export async function handleRequest(service: (q: string) => Promise<AnswerResponse>, request: { method: string; body: unknown }): Promise<{ status: number; body: unknown }> {
  if (request.method !== "POST") return { status: 405, body: { error: "use POST" } };
  let question: string;
  try {
    question = readQuestion(request.body);
  } catch (error) {
    return { status: 400, body: { error: (error as Error).message } };
  }
  try {
    return { status: 200, body: await service(question) };
  } catch {
    return { status: 502, body: { error: "the answer service is unavailable" } };
  }
}

/** Governed semantic search on the live index, mapped to hits. */
export function azureSearch(http: Http, env: Pick<AzureEnv, "searchEndpoint" | "indexName">): Deps["search"] {
  return async (question, asOf) => {
    const response = await http({
      method: "POST",
      url: `${env.searchEndpoint}/indexes/${env.indexName}/docs/search?api-version=${SEARCH_API}`,
      audience: "search",
      body: { search: question, queryType: "semantic", semanticConfiguration: "northbank-semantic", filter: withGovernance(undefined, asOf), select: "id,title,chunk,sourceUri,status,effectiveDate,expiryDate", top: 5 },
    });
    if (response.status !== 200) throw new Error(`search failed: ${response.status} ${azureMessage(response)}`.trim());
    return (response.body.value as Record<string, unknown>[]).map((d) => ({
      id: String(d.id),
      title: String(d.title),
      chunk: String(d.chunk),
      sourceUri: String(d.sourceUri),
      status: String(d.status),
      effectiveDate: String(d.effectiveDate),
      expiryDate: typeof d.expiryDate === "string" ? d.expiryDate : null,
      rerankerScore: typeof d["@search.rerankerScore"] === "number" ? (d["@search.rerankerScore"] as number) : null,
    }));
  };
}

/** One chat completion on the course's Azure OpenAI deployment, with structured outputs. */
export function azureChat(http: Http, env: Pick<AzureEnv, "openaiEndpoint" | "chatDeployment">): Deps["chat"] {
  const base = env.openaiEndpoint.endsWith("/") ? env.openaiEndpoint : `${env.openaiEndpoint}/`;
  return async (messages) => {
    const response = await http({ method: "POST", url: `${base}openai/v1/chat/completions`, audience: "openai", body: { model: env.chatDeployment, messages, response_format: RESPONSE_FORMAT } });
    if (response.status !== 200) throw new Error(`chat failed: ${response.status} ${azureMessage(response)}`.trim());
    const content = response.body?.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error("chat response has no message content");
    return content;
  };
}
