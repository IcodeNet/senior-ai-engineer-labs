/** The answer API's response (step 50). */
export interface Citation {
  label: string;
  title: string;
  sourceUri: string;
}
export interface AnswerResponse {
  answer: string;
  citations: Citation[];
  abstained: boolean;
  reason?: string;
}

/** One line of the stream, as newline-delimited JSON. */
export type AnswerEvent =
  | { type: "status"; stage: "retrieving" | "checking" }
  | { type: "delta"; text: string }
  | { type: "citations"; citations: Citation[] }
  | { type: "done"; abstained: boolean; reason?: string }
  | { type: "error"; message: string };

/**
 * Server side: stream an answer that has already passed every check. The model's raw tokens are never streamed,
 * because a reply that fails validation must not have reached the screen. Deltas split on word boundaries.
 */
export function encodeAnswerEvents(response: AnswerResponse, wordsPerDelta = 3): string[] {
  // TODO: wordsPerDelta a positive integer; events: status retrieving, status checking, one delta per wordsPerDelta words
  // TODO: (split with /\S+\s*/g, so joining the deltas gives the answer), citations, then done (with reason only when present);
  // TODO: each as JSON plus "\n".
  throw new Error("Not implemented: encodeAnswerEvents");
}

const isEvent = (value: unknown): value is AnswerEvent => {
  if (typeof value !== "object" || value === null) return false;
  const e = value as Record<string, unknown>;
  switch (e.type) {
    case "status":
      return e.stage === "retrieving" || e.stage === "checking";
    case "delta":
      return typeof e.text === "string";
    case "citations":
      return Array.isArray(e.citations) && e.citations.every((c) => typeof c?.label === "string" && typeof c?.title === "string" && typeof c?.sourceUri === "string");
    case "done":
      return typeof e.abstained === "boolean";
    case "error":
      return typeof e.message === "string";
    default:
      return false;
  }
};

/**
 * Client side: turn byte or text chunks into events. A line can be split across chunks, and several lines can share
 * one; a line that is not a valid event ends the stream with an error event instead of being guessed at.
 */
export async function* parseEvents(chunks: AsyncIterable<Uint8Array | string>): AsyncGenerator<AnswerEvent> {
  // TODO: decode bytes with one streaming TextDecoder, buffer until "\n", skip blank lines, JSON.parse and check the shape
  // TODO: (isEvent); a bad line yields { type: "error", message: "malformed event" } and ends the stream; parse a final line with no newline.
  throw new Error("Not implemented: parseEvents");
}

export type Phase = "idle" | "loading" | "streaming" | "answered" | "abstained" | "error";
export interface AnswerState {
  phase: Phase;
  text: string;
  citations: Citation[];
  stage?: "retrieving" | "checking";
  reason?: string;
  error?: string;
}
export const INITIAL: AnswerState = { phase: "idle", text: "", citations: [] };

/** The UI state machine. Events after the stream has finished are ignored, so a late line cannot change an answer. */
export function reduceAnswer(state: AnswerState, event: AnswerEvent | { type: "start" }): AnswerState {
  // TODO: start → { phase: loading, text: "", citations: [] }; ignore other events when idle or finished; status sets stage;
  // TODO: delta appends and sets streaming; citations stores them; done → abstained (citations cleared, reason) or answered; error → error.
  throw new Error("Not implemented: reduceAnswer");
}

/** Chunks of a fetch response body, as an async iterable. */
async function* bodyChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * POST the question and feed every event to `onEvent`. HTTP errors and network failures become one error event with a
 * message for people, never the server's text. A stream that ends without "done" is an error too.
 */
export async function streamAnswer(fetchFn: typeof fetch, url: string, question: string, onEvent: (e: AnswerEvent) => void, signal?: AbortSignal): Promise<void> {
  // TODO: POST JSON { question } with accept application/x-ndjson and the signal; AbortError → return silently; other fetch errors →
  // TODO: "Couldn't reach…"; 400 → "Please enter a question of up to 500 characters."; other non-OK or no body → "…unavailable…".
  // TODO: Forward parsed events and stop after done or error; a stream that ends without either → "The answer was interrupted…".
  throw new Error("Not implemented: streamAnswer");
}
