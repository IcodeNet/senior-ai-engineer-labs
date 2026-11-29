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
  // TODO: a JSON object with only a question key; the question a non-empty string of at most MAX_QUESTION characters; return it
  // TODO: trimmed. Errors (TypeError): "the body must be a JSON object", "unknown field: <k>", "question is required", "question is longer than …".
  throw new Error("Not implemented: readQuestion");
}

const abstain = (reason: Reason): AnswerResponse => ({ answer: IDK, citations: [], abstained: true, reason });

/**
 * The answer pipeline: retrieve, re-check governance, decide to abstain, prompt with evidence, validate the reply, check
 * every claim against the evidence it cites, and return the answer with resolved citations. Every failed check is an abstention with a reason.
 */
export function createAnswerService(deps: Deps): (question: string) => Promise<AnswerResponse> {
  // TODO: asOf from deps.now(); search; no hits → abstain no-results; any ungovernedHits(hits, asOf, deps.groups) → ungoverned-results;
  // TODO: top rerankerScore (null counts as below) < minRerankerScore (default 2) → low-relevance; selectEvidence, buildAnswerMessages,
  // TODO: chat, parseModelAnswer (not ok → invalid-model-output; abstained → model-abstained); checkAgainstEvidence, unsupportedNumbers
  // TODO: or unsupportedClaims problems → unsupported-claims; else the answer with citations resolved to { label, title, sourceUri }.
  // TODO: An abstention is { answer: IDK, citations: [], abstained: true, reason }.
  throw new Error("Not implemented: createAnswerService");
}

/** The HTTP contract: POST a JSON object with a question; 400 for a bad body; 502 without details when a dependency fails. */
export async function handleRequest(service: (q: string) => Promise<AnswerResponse>, request: { method: string; body: unknown }): Promise<{ status: number; body: unknown }> {
  // TODO: 405 { error: "use POST" } for other methods; readQuestion errors → 400 { error: message }; service errors → 502
  // TODO: { error: "the answer service is unavailable" } with no details; otherwise 200 with the service's response.
  throw new Error("Not implemented: handleRequest");
}

/** Governed semantic search on the live index, mapped to hits. */
export function azureSearch(http: Http, env: Pick<AzureEnv, "searchEndpoint" | "indexName">): Deps["search"] {
  // TODO: POST docs/search (SEARCH_API, audience search) with search, queryType semantic, semanticConfiguration northbank-semantic,
  // TODO: filter withGovernance(undefined, asOf), select id,title,chunk,sourceUri,status,effectiveDate,expiryDate, top 5; non-200 →
  // TODO: "search failed: <status> <message>"; map value to hits (expiryDate null unless a string), rerankerScore from @search.rerankerScore or null.
  throw new Error("Not implemented: azureSearch");
}

/** One chat completion on the course's Azure OpenAI deployment, with structured outputs. */
export function azureChat(http: Http, env: Pick<AzureEnv, "openaiEndpoint" | "chatDeployment">): Deps["chat"] {
  // TODO: POST <openaiEndpoint>/openai/v1/chat/completions (audience openai) with model = chatDeployment, messages and RESPONSE_FORMAT;
  // TODO: non-200 → "chat failed: <status> <message>"; return choices[0].message.content, or throw when it is not a string.
  throw new Error("Not implemented: azureChat");
}
