// Streaming from step 53. You do not need to change this file.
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
  if (!Number.isInteger(wordsPerDelta) || wordsPerDelta < 1) throw new RangeError("wordsPerDelta must be a positive integer");
  const events: AnswerEvent[] = [{ type: "status", stage: "retrieving" }, { type: "status", stage: "checking" }];
  const words = response.answer.match(/\S+\s*/g) ?? [];
  for (let i = 0; i < words.length; i += wordsPerDelta) events.push({ type: "delta", text: words.slice(i, i + wordsPerDelta).join("") });
  events.push({ type: "citations", citations: response.citations });
  events.push(response.reason === undefined ? { type: "done", abstained: response.abstained } : { type: "done", abstained: response.abstained, reason: response.reason });
  return events.map((e) => `${JSON.stringify(e)}\n`);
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
  const decoder = new TextDecoder();
  let buffer = "";
  const parse = (line: string): AnswerEvent => {
    try {
      const value: unknown = JSON.parse(line);
      return isEvent(value) ? value : { type: "error", message: "malformed event" };
    } catch {
      return { type: "error", message: "malformed event" };
    }
  };
  for await (const chunk of chunks) {
    buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line === "") continue;
      const event = parse(line);
      yield event;
      if (event.type === "error") return;
    }
  }
  buffer += decoder.decode();
  if (buffer.trim() !== "") yield parse(buffer.trim());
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
  if (event.type === "start") return { phase: "loading", text: "", citations: [] };
  if (state.phase === "answered" || state.phase === "abstained" || state.phase === "error" || state.phase === "idle") return state;
  switch (event.type) {
    case "status":
      return { ...state, stage: event.stage };
    case "delta":
      return { ...state, phase: "streaming", text: state.text + event.text };
    case "citations":
      return { ...state, citations: event.citations };
    case "done":
      return event.abstained ? { ...state, phase: "abstained", citations: [], reason: event.reason } : { ...state, phase: "answered" };
    case "error":
      return { ...state, phase: "error", error: event.message };
  }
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
  let response: Response;
  try {
    response = await fetchFn(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/x-ndjson" }, body: JSON.stringify({ question }), signal });
  } catch (error) {
    if ((error as Error).name === "AbortError") return;
    onEvent({ type: "error", message: "Couldn't reach the answer service. Check your connection and try again." });
    return;
  }
  if (response.status === 400) return onEvent({ type: "error", message: "Please enter a question of up to 500 characters." });
  if (!response.ok || !response.body) return onEvent({ type: "error", message: "The answer service is unavailable. Please try again later." });
  let finished = false;
  try {
    for await (const event of parseEvents(bodyChunks(response.body))) {
      if (event.type === "done" || event.type === "error") finished = true;
      onEvent(event);
      if (finished) return;
    }
  } catch (error) {
    if ((error as Error).name === "AbortError") return;
  }
  if (!finished) onEvent({ type: "error", message: "The answer was interrupted. Please try again." });
}
