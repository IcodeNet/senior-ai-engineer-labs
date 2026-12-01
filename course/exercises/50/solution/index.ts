import { SEARCH_API, azureMessage, type AzureEnv, type Http } from "./azure.ts";
import { withGovernance } from "./northbank.ts";
import { IDK, RESPONSE_FORMAT, buildAnswerMessages, checkAgainstEvidence, numbersIn, parseModelAnswer, selectEvidence, ungovernedHits, unsupportedClaims, unsupportedNumbers, type Hit, type Message } from "./pipeline.ts";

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

// A bounded critique-and-revise loop (reflection): a deterministic critic finds unsupported claims with step 7.3's rules,
// a reviser gets one chance to fix them, and a revision that still fails abstains.

/** One claim the critic rejects, with the reason a reviewer (or the reviser) can act on. */
export interface Finding {
  claim: string;
  citations: string[];
  reason: string;
}

const STOP = new Set("a an and are as at be by can do does for from has have how i if in into is it its may of on or our so that the their them then there these this to was we were what when which will with you your".split(" "));
const contentWords = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1 && !STOP.has(w) && !/^\d/.test(w));

/** The sentence-level claims of an answer, each with the [S1]-style labels it cites. */
export function claimsOf(answer: string): { claim: string; citations: string[] }[] {
  return answer
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => ({ claim: sentence.replace(/\s*\[S\d+\]/g, "").trim(), citations: [...new Set([...sentence.matchAll(/\[(S\d+)\]/g)].map((m) => m[1]))] }))
    .filter((c) => c.claim !== "");
}

/**
 * The deterministic critic: step 7.3's claim check (a citation to a source in the prompt, every number present in what it
 * cites, at least `minOverlap` of its content words present), returning a finding with a reason for every failing claim.
 */
export function critique(answer: string, evidence: Record<string, string>, minOverlap = 0.6): Finding[] {
  const findings: Finding[] = [];
  for (const { claim, citations } of claimsOf(answer)) {
    const fail = (reason: string) => findings.push({ claim, citations, reason });
    // Any bracketed token that isn't an [S<n>] label ([constructor], [s1], [S 1]) reads as a citation to the user, so it fails closed.
    const unknown = [...[...claim.matchAll(/\[[^\]]*\]/g)].map((m) => m[0]), ...citations.filter((l) => !Object.hasOwn(evidence, l))];
    if (unknown.length === 0 && citations.length === 0) {
      fail("uncited: the claim cites no source");
      continue;
    }
    if (unknown.length) {
      fail(`unknown citation: ${unknown.join(", ")} is not a source in the prompt`);
      continue;
    }
    const cited = citations.map((l) => evidence[l]).join(" ");
    const citedNumbers = new Set(numbersIn(cited));
    const missing = [...new Set(numbersIn(claim))].filter((n) => !citedNumbers.has(n));
    if (missing.length) {
      fail(`unsupported: ${missing.join(", ")} is not in ${citations.join(", ")}`);
      continue;
    }
    const words = contentWords(claim);
    const citedWords = new Set(contentWords(cited));
    const hits = words.filter((w) => citedWords.has(w)).length;
    if (words.length && hits / words.length < minOverlap) fail(`unsupported: ${hits} of ${words.length} content words appear in ${citations.join(", ")}, below the ${Math.round(minOverlap * 100)}% needed`);
  }
  return findings;
}

/** The reviser: a model asked to rewrite the answer so every claim is supported, given the critic's findings. Injected, so tests use fakes. */
export type Reviser = (input: { question: string; answer: string; findings: Finding[]; evidence: Record<string, string> }, signal: AbortSignal) => Promise<string>;

export type CritiqueResult =
  | { status: "passed"; answer: string; revisions: 0; findings: [] }
  | { status: "revised"; answer: string; revisions: 1; findings: Finding[] }
  | { status: "abstained"; answer: typeof IDK; revisions: 0 | 1; findings: Finding[]; reason: "no-claims" | "revision-failed" | "revision-timeout" | "still-unsupported" };

/**
 * Critique, revise at most once, and abstain rather than loop. An answer with no findings passes through untouched. One
 * with findings goes to the reviser once; the revision is critiqued with the same rules, and any finding, an empty
 * revision, a reviser error or a reviser that misses `timeoutMs` (aborted, its late result ignored) abstains. Every answer
 * the loop returns has passed the critic, so a revision can't add a claim the critic rejects. The critic's overlap rule is
 * a heuristic, though: unsupported words inside a mostly supported sentence can still pass.
 */
export async function critiqueAndRevise(
  input: { question: string; answer: string; evidence: Record<string, string> },
  revise: Reviser,
  options: { minOverlap?: number; timeoutMs?: number } = {},
): Promise<CritiqueResult> {
  const { minOverlap = 0.6, timeoutMs = 10_000 } = options;
  if (!(Number.isInteger(timeoutMs) && timeoutMs > 0)) throw new RangeError("timeoutMs must be a positive integer");
  if (claimsOf(input.answer).length === 0) return { status: "abstained", answer: IDK, revisions: 0, findings: [], reason: "no-claims" };
  const findings = critique(input.answer, input.evidence, minOverlap);
  if (findings.length === 0) return { status: "passed", answer: input.answer, revisions: 0, findings: [] };
  let revised: unknown;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const TIMED_OUT = Symbol("timed out");
  try {
    const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(TIMED_OUT);
      }, timeoutMs);
    });
    const work = Promise.resolve().then(() => revise({ question: input.question, answer: input.answer, findings: findings.map((f) => ({ ...f, citations: [...f.citations] })), evidence: { ...input.evidence } }, controller.signal));
    work.catch(() => undefined); // a late rejection after the timeout is ignored, not unhandled
    revised = await Promise.race([work, timeout]);
  } catch {
    return { status: "abstained", answer: IDK, revisions: 1, findings, reason: "revision-failed" };
  } finally {
    clearTimeout(timer);
  }
  if (revised === TIMED_OUT) return { status: "abstained", answer: IDK, revisions: 1, findings, reason: "revision-timeout" };
  if (typeof revised !== "string" || claimsOf(revised).length === 0) return { status: "abstained", answer: IDK, revisions: 1, findings, reason: "revision-failed" };
  const after = critique(revised, input.evidence, minOverlap);
  if (after.length) return { status: "abstained", answer: IDK, revisions: 1, findings: after, reason: "still-unsupported" };
  return { status: "revised", answer: revised, revisions: 1, findings };
}
