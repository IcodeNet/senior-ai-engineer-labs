# Streaming a checked answer

> **Cost notice.** This step is offline: the stream comes from a fake `fetch`, and nothing calls a network.

## Concept

Users wait more happily when something happens. Streaming shows progress at once and the answer as it arrives. In a grounded FAQ there is a catch: the answer API (step 8.4, The grounded answer API) must check the *whole* reply (schema, citations, numbers, every claim) before anyone sees it. So the course streams **progress and the checked answer**, never the model's raw tokens:

```text
server
  ─► {"type":"status","stage":"retrieving"}
  ─► {"type":"status","stage":"checking"}
       (while search and checks run)
  ─► {"type":"delta","text":"No. There is "}
  ─► {"type":"delta","text":"no fee for "} …
       (the checked answer, word by word)
  ─► {"type":"citations","citations":[…]}
  ─► {"type":"done","abstained":false}

client
  ─► parse NDJSON across chunk boundaries
  ─► reduce into UI state:
       idle → loading → streaming
            → answered | abstained | error
```

Why a senior engineer cares: "stream the tokens" is the default in every chat tutorial. In a regulated product, a sentence that fails a check later can't be taken back once it has been on screen.

## Theory

**Validate, then stream.** Token streaming saves seconds of perceived latency, but the fail-closed checks of Module 8 need the complete reply. Azure OpenAI makes the same trade-off for content filtering. By default, streamed completions are buffered and checked before they are returned. The **asynchronous filter** mode returns tokens without buffering, and Microsoft warns that harmful sections "could be displayed to the user" before the delayed signal arrives. The course chooses the default for grounding too: status events during retrieval and checking, then the approved answer streamed in small deltas. The cost is time to first word. The benefit is that nothing unchecked ever appears.

**The wire format.** Newline-delimited JSON (`application/x-ndjson`) is one JSON event per line. It works with `fetch` and `ReadableStream`, survives proxies, and is easy to test. The client must handle a line split across network chunks, several lines in one chunk, and multi-byte characters split across byte chunks: one `TextDecoder` in streaming mode handles the last of these. Every event is checked against the known types. An unknown or malformed line ends the stream with an error. Guessing at it could put text on screen that the server never sent.

**A state machine, not flags.** The UI state moves `idle → loading → streaming → answered | abstained | error`, driven only by events. Events after the end are ignored, so a late line can't alter a finished answer. A new question starts again. A stream that ends without `done` is **interrupted**, an error, and never a half-answer presented as complete.

**Errors for people.** HTTP 400 means the question is invalid, and the user can fix it. 502 and network failures mean try later. The client writes those messages itself and never shows the server's error text, which can contain internal details. Aborting a request (a new question, leaving the page) is silent.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Get started with the chat using your own data sample for JavaScript](https://learn.microsoft.com/en-us/azure/developer/javascript/ai/get-started-app-chat-template) · quickstart · about 45 min · to go deeper. Deploys a full JavaScript RAG chat app over Azure AI Search, with a setting to stream responses.
<!-- learn:end -->

## Check questions

```question
prompt: Why does the FAQ stream the checked answer instead of the model's raw tokens?
answer: The API's checks (schema, citations, numbers, every claim) need the complete reply, and a failed answer is replaced by "I don't know". Streaming raw tokens would show text that may later fail a check and cannot be taken back.
explanation: >-
  Status events keep the wait visible; the approved answer still streams in deltas. Azure OpenAI's default streaming
  makes the same choice for content filtering, and its asynchronous mode documents the risk of the other choice.
```

```question
prompt: A network chunk ends in the middle of a JSON line. What must the client do?
answer: Keep the partial line in a buffer and parse it only when the newline arrives in a later chunk; decode bytes with a streaming TextDecoder so split multi-byte characters survive.
explanation: >-
  Chunk boundaries are arbitrary. Parsing per chunk works in local tests and fails in production behind proxies.
```

```question
prompt: The stream ends after three deltas, with no done event. What should the UI show?
options:
  - An error saying the answer was interrupted, with a way to try again
  - The partial text as the answer
  - Nothing, and keep the spinner running
  - The partial text with the citations it has so far
answer: An error saying the answer was interrupted, with a way to try again
explanation: >-
  Only done marks an answer as complete. A half-answer presented as complete is a wrong answer.
```

```question
prompt: Why does the client refuse an event type it does not know, such as {"type":"html","html":"..."}?
answer: An unknown event means the client and server disagree about the contract, or something is injecting content. Rendering it by guessing could put unchecked or unsafe content on screen, so the stream ends with an error.
explanation: >-
  Strict parsing on the client mirrors zod's strictness on the server (step 8.3, Zod validates structure, not truth).
```

```question
prompt: "The answer API returns 502 with body \"upstream: oai-prod-weu 401 token expired\". What does the user see?"
answer: A message the client writes itself, "The answer service is unavailable. Please try again later.", never the server's text, which can reveal internal endpoints and errors.
explanation: >-
  The status code decides the message; operators read details in the server's logs.
```

## Hands-on

Implement in `index.ts`:

- `encodeAnswerEvents(response, wordsPerDelta)`: the server side. Status events, then word-boundary deltas of the checked answer, then citations and done.
- `parseEvents(chunks)`: NDJSON across chunk boundaries and split multi-byte characters, with strict event shapes.
- `reduceAnswer(state, event)`: the UI state machine, which ignores late events.
- `streamAnswer(fetchFn, url, question, onEvent, signal)`: POST, stream, friendly errors, interruption detection and silent abort.

## Recap and next

You can stream a grounded answer without showing unchecked text, parse NDJSON robustly, and drive a UI from a small state machine. **Next:** step 9.2 (Rendering answers and citations safely) renders the answer and its sources safely.
