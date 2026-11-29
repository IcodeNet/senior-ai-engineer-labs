# The FAQ screen: states and accessibility

> **Cost notice.** This step is offline. The component tests and the preview use `fake.ts`, an answer service that streams canned, already-checked answers. Nothing calls Azure.

## Concept

This step puts steps 9.1 and 9.2 together into one React component, `FaqApp`. It is the whole screen a Northbank customer uses: a labelled question box, progress while the API searches and checks, the answer streaming in, its sources, a clear "I don't know", and errors that the user can recover from:

```text
 idle ──Ask──► loading ("Searching approved answers…", "Checking the answer…")  ← role="status", aria-live="polite"
                 │
                 ├─► streaming (text grows, section aria-busy="true") ─► answered (sources, links, focus → "Answer")
                 ├─► abstained ("No approved answer found", next step, focus → heading)
                 └─► error (role="alert", friendly message, "Try again")
```

Why a senior engineer cares: most of what goes wrong in production UIs isn't the happy path. It is a stream that stops, a double submit, a screen reader that hears nothing, or an "I don't know" that looks like a crash. The tests here pin every state.

## Theory

**Inject the transport.** `FaqApp` takes `fetchFn`. Tests pass a fake that streams canned answers, or one whose lines the test releases one at a time, so the loading and streaming states can be checked exactly. The preview passes the same fake with a delay. In production it is `window.fetch` pointed at the step 8.4 (The grounded answer API) API, served with the NDJSON stream from step 9.1 (Streaming a checked answer).

**States, not spinners.** The reducer from step 9.1 (Streaming a checked answer) drives everything. Loading shows the current stage. Streaming shows the text so far, with citation markers left as plain text until the answer is complete, because a source list for half an answer would mislead. Answered shows the sources. Abstained has its own heading and a next step, and is never styled as an error. Error shows the client's own message and a **Try again** that re-asks the same question. A new question aborts the old request, and Ask is disabled while an answer is in flight, so a double click can't race two streams.

**Accessibility basics.**

- **Labels.** The textarea has a `<label>` and an `aria-describedby` hint that says where answers come from. `maxLength` enforces the API's 500-character limit before the request is sent.
- **Live regions.** One `role="status"` (polite) region announces progress. Errors use `role="alert"`, which is announced immediately. Don't put the streaming text itself in a live region, or a screen reader would read every delta.
- **Busy and focus.** The answer section has `aria-busy="true"` while it streams. When the answer or abstention is complete, focus moves to its heading (`tabIndex={-1}`), so keyboard and screen-reader users land on the result.
- **Keyboard and contrast.** Native `<form>`, `<button>` and `<textarea>` give keyboard behaviour for free. The preview keeps a visible `:focus-visible` outline.

Automated tests catch structure (roles, names, states). They don't replace a pass with a real screen reader and a keyboard.

**The preview.** `lab.json` declares a **simple** app. The workshop serves `index.html`, which loads `app.tsx`, bundled by the engine. That page renders `FaqApp` with the fake service, so you can try the screen in the in-workshop browser. It runs in the workshop's sandbox origin and makes no network calls.

## Check questions

```question
prompt: Why does the UI put progress in a polite live region but not the streaming answer text?
answer: The status region announces short stage changes once each. Streaming text changes many times a second; in a live region a screen reader would read every fragment. Focus moves to the complete answer instead.
explanation: >-
  aria-busy on the answer section tells assistive technology that it is still changing.
```

```question
prompt: Why are citation markers shown as plain text while the answer is still streaming?
answer: The source list belongs to a complete, checked answer. Linking sources to half an answer, or to an answer that may yet end as an error, would suggest a grounding that is not established.
explanation: >-
  Once done arrives, the markers become links and the source list appears.
```

```question
prompt: The user clicks Ask twice quickly. What prevents two answers racing into the same screen?
answer: Ask is disabled while an answer is in flight, every new question aborts the previous request, and events from an aborted request are ignored.
explanation: >-
  Without the abort, a slow first answer could finish after a fast second one and overwrite it.
```

```question
prompt: How should "I don't know" look different from an error?
options:
  - It is a normal result with its own heading and a next step; an error is an alert with a retry
  - Both should show a red alert so users notice
  - "\"I don't know\" should be hidden and replaced with a search link"
  - Both should show the same retry button
answer: It is a normal result with its own heading and a next step; an error is an alert with a retry
explanation: >-
  Abstaining is the system working as designed; an error means it did not work. Users and monitoring need to tell
  them apart.
```

```question
prompt: The component tests pass. What do they not prove about accessibility?
answer: They prove structure (labels, roles, live regions, focus targets), not the experience. A pass with a real screen reader and keyboard, and contrast checks, are still needed.
explanation: >-
  Automated checks catch regressions cheaply; manual checks find what roles alone cannot express.
```

## Hands-on

`stream.ts` (step 9.1, Streaming a checked answer), `citations.tsx` (step 9.2, Rendering answers and citations safely) and `fake.ts` are provided. Implement `FaqApp` in `FaqApp.tsx`: the form, the states, the live region, the alert with **Try again**, the answer and abstention sections, abort on a new question or unmount, and focus on completion.

The component tests (testing-library in jsdom) ask real questions of the fake service. They hold the stream to check each loading and streaming state, and they check that a 502 never shows the server's text, that retry works, and that an interrupted stream is an error. Open the **Preview** to try the screen with the fake service.

## Recap and next

You can build a React FAQ screen on a streaming, grounded API: safe rendering, honest states, an abstention that reads as a result, errors that recover, and accessibility basics that tests can check. **Next:** Module 10 (planned) puts the same search behind an agent's tool, with authorized actions.

## Further reading

- [Content streaming in Azure OpenAI](https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/content-streaming)
- [Connect your app using identities (keyless)](https://learn.microsoft.com/en-us/azure/search/search-security-rbac-client-code)
