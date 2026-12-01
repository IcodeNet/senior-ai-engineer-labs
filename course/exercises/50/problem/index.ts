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
  // TODO: split on whitespace after . ! or ?; per sentence the distinct [S<n>] labels, the text without them (trimmed); drop empty ones.
  throw new Error("Not implemented: claimsOf");
}

/**
 * The deterministic critic: step 7.3's claim check (a citation to a source in the prompt, every number present in what it
 * cites, at least `minOverlap` of its content words present), returning a finding with a reason for every failing claim.
 */
export function critique(answer: string, evidence: Record<string, string>, minOverlap = 0.6): Finding[] {
  // TODO: for each claim, one finding at most, checked in this order (Object.hasOwn for evidence labels):
  // TODO:   no [S<n>] label and no other bracketed token → "uncited: the claim cites no source"
  // TODO:   bracketed tokens that aren't [S<n>] labels (as written, e.g. "[constructor]"), then labels not in evidence →
  // TODO:   "unknown citation: <tokens and labels, comma-separated> is not a source in the prompt"
  // TODO:   distinct numbers missing from the cited text → "unsupported: <numbers> is not in <labels>"
  // TODO:   content-word overlap below minOverlap → "unsupported: <hits> of <n> content words appear in <labels>, below the <pct>% needed"
  throw new Error("Not implemented: critique");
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
  // TODO: no claims → abstained "no-claims" (revisions 0). No findings → passed, the answer untouched, the reviser never called.
  // TODO: options: minOverlap (default 0.6) and timeoutMs (default 10_000; not a positive integer → RangeError).
  // TODO: race the single revise call (with an AbortSignal) against timeoutMs: on timeout abort it, ignore its late
  // TODO: result or rejection, clear the timer, and abstain "revision-timeout".
  // TODO: otherwise call revise once with copies of the findings and evidence. A throw, a non-string or a revision with no
  // TODO: claims → abstained "revision-failed". Critique the revision with the same rules: any finding → abstained
  // TODO: "still-unsupported" with the new findings; none → revised, with the original findings. Never revise twice.
  throw new Error("Not implemented: critiqueAndRevise");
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
  // TODO: never throw; read answer, evidence (own [S<n>] string entries) and summary once. A bad answer, evidence or input →
  // TODO:   summary "invalid" with one finding (step null, text "") and answer { passes: false, findings: [] }.
  // TODO: the verdict first, from critique(answer, evidence, minOverlap) alone: passes when the answer has claims and no findings.
  // TODO: summary undefined or null → "not-available". Not a list of { type: "summary_text", text: string } parts (own
  // TODO:   properties, holes refused) or more than MAX_SUMMARY_CHARS in total (checked while reading) → "invalid". Joined
  // TODO:   text empty or "[redacted]" → "not-available".
  // TODO: each sentence is a step; findings, in this order per step: instructions ("gives instructions, which the evaluator
  // TODO:   ignores: a summary is data, not a command"), an approval ("claims an approval, which a reasoning summary can't
  // TODO:   grant"), each [..] token that isn't exactly an [S<n>] the answer cites ("cites <token>, which the answer doesn't
  // TODO:   cite"), numbers (labels removed) not in the cited evidence or, with no citation, the answer's sources ("states
  // TODO:   <n, m>, which isn't in <labels | the answer's sources>"), and a contradiction (a claim sharing at least minOverlap
  // TODO:   of its content words, negated on one side only: "contradicts the answer's claim \"<claim>\""). Texts at most 200 characters.
  throw new Error("Not implemented: evaluateReasoningSummary");
}
