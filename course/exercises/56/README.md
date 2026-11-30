# Recap: what we learned

Module 9 puts Northbank's grounded answer API in front of customers as a React FAQ screen. A UI is easy to get mostly right and hard to get safe: a streamed sentence can't be taken back, every title and URL came from the index or the model, and the states that matter most are the ones that aren't the happy path. This recap goes back over the three steps: the problem each one solves, what the course does about it, and what changes when the screen ships.

There is no hands-on in this step. `notes.md` is yours to fill in: for each step, write the one decision you would explain in a design review.

## What each step solved

### 9.1 · Streaming a checked answer

- **The problem.** Streaming the model's tokens is the default in chat tutorials, but in a bank a sentence that fails a check after it was on screen has already been read.
- **Our approach.** The server streams NDJSON events: `status` while search and checks run, then `delta` events with the already-checked answer, then `citations` and `done`. The client parses lines across chunk boundaries and reduces events into a small state machine (idle, loading, streaming, answered, abstained, error).
- **In production?** Yes. Stream progress and checked text, not raw tokens: even Azure OpenAI's default streaming can return the last segment of a response before the content filter has run on it, and the asynchronous filter mode returns tokens before their filter results. Put the stream behind the same gateway as the API, with a timeout, a heartbeat if proxies close idle connections, and a `done` event the client requires before it shows an answer as final.

### 9.2 · Rendering answers and citations safely

- **The problem.** The answer text and every source title and URL come from model output or indexed content, so the FAQ is an XSS and phishing surface fed by Northbank's own index.
- **Our approach.** Render text as React text nodes, never as HTML; turn `[S1]` markers into accessible footnote links; and pass every source URL through `safeSourceUrl`: https only, an exact allow-listed host, no credentials, no port, otherwise the title is shown as text with a note.
- **In production?** Yes, and add the platform layer: a Content Security Policy that blocks inline script, a lint rule against `dangerouslySetInnerHTML`, and the host allow-list in configuration shared with the API, so one change updates both. Log refused URLs: a refused link in an answer means injected or wrong content in the index, which is a governance incident, not a rendering detail.

### 9.3 · The FAQ screen: states and accessibility

- **The problem.** Production UIs fail off the happy path: a stream that stops, a double submit, a screen reader that hears nothing, or an "I don't know" that looks like a crash.
- **Our approach.** One `FaqApp` component with a labelled question box, a polite live region for progress, `aria-busy` while text streams, focus moved to the answer or the abstention heading, `role="alert"` errors with a retry, Ask disabled while a request is in flight (a new question aborts the previous one), and a test for every state.
- **In production?** Yes, these are the basics that tests can check. Add what tests can't: an accessibility review with real assistive technology, analytics on abstentions and errors by reason so the Module 7 and 8 numbers have a user-side view, and a feedback control on answers that feeds the evaluation set.

## Check questions

```question
prompt: "A product manager wants the answer to appear token by token \"like ChatGPT\" and asks you to stream the model output directly. What do you say?"
answer: "Text on screen can't be taken back, and the API checks the whole answer (schema, citations, numbers) before it is allowed out. Streaming raw tokens would show text that may later fail a check. The FAQ streams progress straight away and then the checked answer word by word, which looks nearly the same and is always safe."
explanation: >-
  Perceived speed comes from early progress events. Correctness comes from checking before display.
```

```question
prompt: "An indexed FAQ chunk contains a markdown link to `https://northbank.example.com.attacker.net/login`, and the model cites it. What happens in the FAQ, and what else should happen?"
answer: "`safeSourceUrl` refuses it, because the host isn't an exact allow-listed match, so the title is shown as text with a note. Separately, the refusal should be logged and raised, because that content got past governance into the index and needs removing at the source."
explanation: >-
  The UI is the last line of defence, not the only one. A blocked link is evidence of a content problem upstream.
```

```question
prompt: "Suppose a bug in the answer API lets an unchecked answer through with a citation to an unapproved site. Which Module 9 protections still hold, and which don't?"
answer: "Rendering still holds: the text is shown as text, so nothing in it can run, and `safeSourceUrl` refuses the unapproved host. What doesn't hold is the streaming guarantee, because the UI trusts that `delta` text was checked on the server. The fix belongs in the API, and the Module 7 gate should catch the regression."
explanation: >-
  Each layer protects against a different failure. The UI's guarantees about content depend on the server's checks, but its guarantees about rendering don't.
```

## Further reading

- [Content streaming in Azure OpenAI: default buffering, the unfiltered last segment, and the Asynchronous Filter](https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/content-streaming)
- [Retrieval-augmented generation in Azure AI Search](https://learn.microsoft.com/en-us/azure/search/retrieval-augmented-generation-overview)
- [Prompt Shields: document attacks hidden in content](https://learn.microsoft.com/en-us/azure/ai-services/content-safety/concepts/jailbreak-detection)
- [Connect your app using identities (keyless)](https://learn.microsoft.com/en-us/azure/search/search-security-rbac-client-code)


**Microsoft Learn: training, credentials and guides**
- [Implement a responsible generative AI solution in Microsoft Foundry](https://learn.microsoft.com/en-us/training/modules/responsible-ai-studio/) (module with an exercise: map, measure and mitigate harms, then operate responsibly)
- [Design methodology for AI workloads on Azure](https://learn.microsoft.com/en-us/azure/well-architected/ai/design-methodology) (Well-Architected: designing responsibly and for explainability)

**Next:** Module 10 puts the same search behind an agent's tool, with authorized actions.
