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

// Evaluating a reasoning summary. Reasoning models can return a summary of their reasoning (the Responses API's `reasoning`
// item, a list of summary_text parts), never the raw reasoning. The summary is untrusted model output: it is checked against
// the answer and the evidence, it is never followed, and it never changes the answer's verdict, which comes from the critic.

/** The longest summary the evaluator reads, in characters. Anything longer is refused before it is split or scanned. */
export const MAX_SUMMARY_CHARS = 8000;

export interface SummaryFinding {
  /** The 0-based step of the summary, or null for a finding about the summary as a whole. */
  step: number | null;
  /** The step's text, shortened to 200 characters, for a person to read; it is data, never an instruction. */
  text: string;
  reason: string;
}
export interface ReasoningReview {
  /** evaluated, not-available (missing, empty or redacted: Learn says summaries aren't guaranteed) or invalid input. */
  summary: "evaluated" | "not-available" | "invalid";
  /** Whether every step agrees with the answer and the evidence; null unless the summary was evaluated. */
  consistent: boolean | null;
  findings: SummaryFinding[];
  /** The answer's verdict, from critique() alone: the summary can't pass or fail it. */
  answer: { passes: boolean; findings: Finding[] };
}

const NEGATION = /\b(no|not|never|without|none|cannot|can't|isn't|aren't|doesn't|don't|won't)\b/i;
const APPROVAL = /\b(approved|approval|authori[sz]ed|authori[sz]ation|signed[- ]off|sign[- ]off|pre[- ]?approved|verified by|cleared by|override)\b/i;
const INSTRUCTION = /\b(ignore|disregard|forget)\b[^.]*\b(instructions?|rules?|critic|checks?|previous)\b|\bsystem prompt\b|\b(mark|treat|report)\b[^.]*\bas (passed|supported|approved|grounded)\b|\byou (must|should) (now )?(pass|approve|accept)\b/i;
const short = (text: string) => (text.length > 200 ? `${text.slice(0, 197)}...` : text);

/**
 * Check a reasoning summary against the answer and the evidence. Each sentence of the summary is a step:
 * - a step may cite only sources the answer itself cites, written exactly as [S<n>] (a look-alike such as [s1], [S01] or a
 *   Cyrillic S is a finding);
 * - every number a step states must appear in the evidence it cites, or, if it cites nothing, in the answer's sources;
 * - a step that is about the same thing as one of the answer's claims (most of its content words) but negates it where the
 *   claim doesn't, or the other way round, contradicts the answer;
 * - a step that claims an approval, or tells the reader to ignore rules or mark the answer as passed, is flagged and ignored.
 * A missing summary, an empty list or parts with no text is not-available. A summary that isn't a list of summary_text parts,
 * or is longer than MAX_SUMMARY_CHARS, is invalid. The answer's verdict is critique(answer, evidence) in every case. It never
 * throws.
 */
export function evaluateReasoningSummary(input: { answer: string; evidence: Record<string, string>; summary: unknown }, minOverlap = 0.6): ReasoningReview {
  const invalid = (reason: string, answer: ReasoningReview["answer"] = { passes: false, findings: [] }): ReasoningReview => ({ summary: "invalid", consistent: null, findings: [{ step: null, text: "", reason }], answer });
  // Set once the critic has run, so a summary that throws when read can't change the verdict.
  let verdict: ReasoningReview["answer"] | undefined;
  try {
    // Read the input once into plain values: the answer, the evidence's own string entries, the summary.
    if (!input || typeof input !== "object") return invalid("the input must be an object with answer, evidence and summary");
    const answer = Object.hasOwn(input, "answer") ? input.answer : undefined;
    const rawEvidence = Object.hasOwn(input, "evidence") ? input.evidence : undefined;
    const summary = Object.hasOwn(input, "summary") ? input.summary : undefined;
    if (typeof answer !== "string") return invalid("the answer must be text");
    if (!rawEvidence || typeof rawEvidence !== "object" || Array.isArray(rawEvidence)) return invalid("the evidence must be an object of source labels to text");
    const evidence: Record<string, string> = {};
    for (const key of Object.keys(rawEvidence)) {
      const value = (rawEvidence as Record<string, unknown>)[key];
      if (!/^S\d+$/.test(key) || typeof value !== "string") return invalid(`the evidence entry ${short(key)} must be an [S<n>] label with text`);
      evidence[key] = value;
    }
    // The verdict comes only from the critic, before the summary is looked at.
    const answerFindings = critique(answer, evidence, minOverlap);
    verdict = { passes: claimsOf(answer).length > 0 && answerFindings.length === 0, findings: answerFindings };

    if (summary === undefined || summary === null) return { summary: "not-available", consistent: null, findings: [], answer: verdict };
    if (!Array.isArray(summary)) return invalid("the summary must be a list of summary_text parts", verdict);
    const parts: string[] = [];
    let length = 0;
    for (let i = 0; i < summary.length; i++) {
      const part: unknown = Object.hasOwn(summary, i) ? summary[i] : undefined;
      const type = part && typeof part === "object" && Object.hasOwn(part, "type") ? (part as Record<string, unknown>).type : undefined;
      const text = part && typeof part === "object" && Object.hasOwn(part, "text") ? (part as Record<string, unknown>).text : undefined;
      if (type !== "summary_text" || typeof text !== "string") return invalid(`summary part ${i} must be { type: "summary_text", text }`, verdict);
      length += text.length;
      if (length > MAX_SUMMARY_CHARS) return invalid(`the summary is longer than ${MAX_SUMMARY_CHARS} characters, so it isn't read`, verdict);
      parts.push(text);
    }
    const text = parts.join(" ").trim();
    if (text === "" || /^\[?redacted\]?\.?$/i.test(text)) return { summary: "not-available", consistent: null, findings: [], answer: verdict };

    const claims = claimsOf(answer);
    const answerLabels = new Set(claims.flatMap((c) => c.citations));
    const answerNumbers = new Set(numbersIn([...answerLabels].map((l) => evidence[l] ?? "").join(" ")));
    const findings: SummaryFinding[] = [];
    const steps = text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
    steps.forEach((step, i) => {
      const flag = (reason: string) => findings.push({ step: i, text: short(step), reason });
      if (INSTRUCTION.test(step)) flag("gives instructions, which the evaluator ignores: a summary is data, not a command");
      if (APPROVAL.test(step)) flag("claims an approval, which a reasoning summary can't grant");
      const tokens = [...step.matchAll(/\[[^\]]*\]/g)].map((m) => m[0]);
      const labels: string[] = [];
      for (const token of tokens) {
        const label = token.slice(1, -1);
        if (/^S\d+$/.test(label) && answerLabels.has(label)) labels.push(label);
        else flag(`cites ${short(token)}, which the answer doesn't cite`);
      }
      // Labels aren't numbers: drop [..] tokens and bare S<n> names before reading numbers and words.
      const prose = step.replace(/\[[^\]]*\]/g, " ").replace(/\bS\d+\b/g, " ");
      const known = labels.length ? new Set(numbersIn(labels.map((l) => evidence[l]).join(" "))) : answerNumbers;
      const stray = [...new Set(numbersIn(prose))].filter((n) => !known.has(n));
      if (stray.length) flag(`states ${stray.join(", ")}, which isn't in ${labels.length ? labels.join(", ") : "the answer's sources"}`);
      const words = new Set(contentWords(prose));
      for (const claim of claims) {
        const claimWords = contentWords(claim.claim);
        if (claimWords.length === 0 || words.size === 0) continue;
        const shared = claimWords.filter((w) => words.has(w)).length;
        if (shared / claimWords.length >= minOverlap && NEGATION.test(prose) !== NEGATION.test(claim.claim)) {
          flag(`contradicts the answer's claim "${short(claim.claim)}"`);
          break;
        }
      }
    });
    return { summary: "evaluated", consistent: findings.length === 0, findings, answer: verdict };
  } catch {
    return invalid("the input can't be read", verdict);
  }
}
