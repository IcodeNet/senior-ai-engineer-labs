import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { INITIAL, encodeAnswerEvents, parseEvents, reduceAnswer, streamAnswer, type AnswerEvent, type AnswerResponse } from "./index.ts";

const ANSWER: AnswerResponse = {
  answer: "No, there is no fee: the payment is returned unpaid [S1].",
  citations: [{ label: "S1", title: "Overdraft fees", sourceUri: "https://support.northbank.example/faq/overdraft-fees" }],
  abstained: false,
};
const IDK: AnswerResponse = { answer: "I don't know based on Northbank's approved answers.", citations: [], abstained: true, reason: "no-results" };
async function* from(...chunks: (string | Uint8Array)[]) {
  for (const c of chunks) yield c;
}
const collect = async (chunks: AsyncIterable<string | Uint8Array>) => {
  const out: AnswerEvent[] = [];
  for await (const e of parseEvents(chunks)) out.push(e);
  return out;
};
const body = (lines: string[], status = 200) =>
  new Response(new ReadableStream({ start(c) { for (const l of lines) c.enqueue(new TextEncoder().encode(l)); c.close(); } }), { status, headers: { "content-type": "application/x-ndjson" } });

describe("the server streams a checked answer", () => {
  test("status, then the answer in word-boundary deltas, then citations, then done", () => {
    const events = encodeAnswerEvents(ANSWER, 4).map((l) => JSON.parse(l));
    assert.deepEqual(events.slice(0, 2), [{ type: "status", stage: "retrieving" }, { type: "status", stage: "checking" }]);
    const deltas = events.filter((e) => e.type === "delta").map((e) => e.text);
    assert.equal(deltas.join(""), ANSWER.answer);
    assert.equal(deltas[0], "No, there is no ");
    assert.deepEqual(events.at(-2), { type: "citations", citations: ANSWER.citations });
    assert.deepEqual(events.at(-1), { type: "done", abstained: false });
    assert.ok(encodeAnswerEvents(ANSWER).every((l) => l.endsWith("\n") && !l.slice(0, -1).includes("\n")));
  });

  test("an abstention streams with its reason and no citations", () => {
    const events = encodeAnswerEvents(IDK).map((l) => JSON.parse(l));
    assert.deepEqual(events.at(-1), { type: "done", abstained: true, reason: "no-results" });
    assert.throws(() => encodeAnswerEvents(ANSWER, 0), RangeError);
  });
});

describe("parsing the stream", () => {
  test("lines split across chunks and several lines in one chunk both parse", async () => {
    const text = encodeAnswerEvents(ANSWER).join("");
    const split = [text.slice(0, 7), text.slice(7, 60), text.slice(60)];
    assert.deepEqual(await collect(from(...split)), await collect(from(text)));
    assert.equal((await collect(from(text))).at(-1)?.type, "done");
  });

  test("multi-byte characters split across byte chunks decode correctly", async () => {
    const bytes = new TextEncoder().encode(`${JSON.stringify({ type: "delta", text: "£5 – café" })}\n`);
    const cut = bytes.length - 4; // inside the two bytes of "é"
    const events = await collect(from(bytes.slice(0, cut), bytes.slice(cut)));
    assert.deepEqual(events, [{ type: "delta", text: "£5 – café" }]);
  });

  test("a malformed or unknown line ends the stream with an error, and nothing after it is read", async () => {
    assert.deepEqual(await collect(from('{"type":"delta","text":"a"}\n', "not json\n", '{"type":"delta","text":"b"}\n')), [
      { type: "delta", text: "a" },
      { type: "error", message: "malformed event" },
    ]);
    assert.deepEqual(await collect(from('{"type":"html","html":"<b>x</b>"}\n')), [{ type: "error", message: "malformed event" }]);
    assert.deepEqual(await collect(from('{"type":"citations","citations":[{"label":"S1"}]}\n')), [{ type: "error", message: "malformed event" }]);
    assert.deepEqual(await collect(from('{"type":"done","abstained":false}')), [{ type: "done", abstained: false }], "a final line without a newline still counts");
  });
});

describe("the UI state machine", () => {
  const run = (events: (AnswerEvent | { type: "start" })[]) => events.reduce(reduceAnswer, INITIAL);

  test("start → loading → streaming → answered, accumulating text and citations", () => {
    const events = encodeAnswerEvents(ANSWER).map((l) => JSON.parse(l) as AnswerEvent);
    assert.equal(run([{ type: "start" }]).phase, "loading");
    assert.equal(run([{ type: "start" }, events[0]]).stage, "retrieving");
    assert.equal(run([{ type: "start" }, ...events.slice(0, 3)]).phase, "streaming");
    const done = run([{ type: "start" }, ...events]);
    assert.deepEqual([done.phase, done.text, done.citations], ["answered", ANSWER.answer, ANSWER.citations]);
  });

  test("an abstention ends with no citations and its reason; an error keeps its message", () => {
    const events = encodeAnswerEvents(IDK).map((l) => JSON.parse(l) as AnswerEvent);
    const done = run([{ type: "start" }, ...events]);
    assert.deepEqual([done.phase, done.citations, done.reason], ["abstained", [], "no-results"]);
    assert.deepEqual(run([{ type: "start" }, { type: "error", message: "m" }]).error, "m");
  });

  test("events before start or after the end are ignored", () => {
    assert.equal(run([{ type: "delta", text: "x" }]).phase, "idle");
    const done = run([{ type: "start" }, { type: "done", abstained: false }, { type: "delta", text: "late" }, { type: "error", message: "late" }]);
    assert.deepEqual([done.phase, done.text], ["answered", ""]);
    assert.equal(run([{ type: "start" }, { type: "done", abstained: false }, { type: "start" }]).phase, "loading", "a new question starts again");
  });
});

describe("the client", () => {
  const capture = () => {
    const events: AnswerEvent[] = [];
    return { events, on: (e: AnswerEvent) => events.push(e) };
  };

  test("POSTs the question as JSON and delivers every event", async () => {
    const requests: { url: string; init?: RequestInit }[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => (requests.push({ url, init }), body(encodeAnswerEvents(ANSWER)))) as typeof fetch;
    const { events, on } = capture();
    await streamAnswer(fetchFn, "/api/answer", "Any fee?", on);
    assert.equal(requests[0].init?.method, "POST");
    assert.equal(requests[0].init?.body, JSON.stringify({ question: "Any fee?" }));
    assert.equal(events.at(-1)?.type, "done");
  });

  test("HTTP and network failures become one friendly error, never the server's text", async () => {
    for (const [response, message] of [
      [body(['{"error":"internal: oai-secret.example 401"}'], 502), /unavailable/],
      [body([], 400), /up to 500 characters/],
    ] as const) {
      const { events, on } = capture();
      await streamAnswer((async () => response) as unknown as typeof fetch, "/api/answer", "q", on);
      assert.equal(events.length, 1);
      assert.equal(events[0].type, "error");
      assert.match((events[0] as { message: string }).message, message);
      assert.ok(!JSON.stringify(events).includes("oai-secret"));
    }
    const offline = capture();
    await streamAnswer((async () => { throw new TypeError("fetch failed"); }) as typeof fetch, "/api/answer", "q", offline.on);
    assert.match((offline.events[0] as { message: string }).message, /Couldn't reach/);
  });

  test("a stream that stops before done is reported as interrupted; an abort is silent", async () => {
    const cut = capture();
    await streamAnswer((async () => body(encodeAnswerEvents(ANSWER).slice(0, 4))) as typeof fetch, "/api/answer", "q", cut.on);
    assert.match((cut.events.at(-1) as { message: string }).message, /interrupted/);
    const aborted = capture();
    await streamAnswer((async () => { throw new DOMException("aborted", "AbortError"); }) as typeof fetch, "/api/answer", "q", aborted.on);
    assert.deepEqual(aborted.events, []);
  });
});
