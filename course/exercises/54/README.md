# Rendering answers and citations safely

> **Cost notice.** This step is offline: component tests run in jsdom, with no network and no cost.

## Concept

The answer text and every source title and URL started as model output or indexed content. A browser treats them as untrusted input. The FAQ renders them so that nothing in them can run, and nothing can turn into a link the bank didn't approve:

```text
"…returned unpaid [S1]."
  ─► splitAnswer
  ─► text nodes +
     <sup><a href="#cite-S1"
       aria-label="Source 1">1</a></sup>

{ title, sourceUri }
  ─► safeSourceUrl: https only, exact
     allow-listed host, no credentials, no port
     ├─ allowed ─► <a href=… target="_blank"
     │             rel="noopener noreferrer">
     │             title</a>
     └─ refused ─► title as text + "(link not
                   shown: not an approved
                   Northbank address)"
```

Why a senior engineer cares: a RAG UI is an XSS and phishing surface fed by your own index. Step 6.4 (Prompt injection inside retrieved text) showed how retrieved text can carry an exfiltration link. The UI is the last place to stop it.

## Theory

**Text, never HTML.** React escapes text children, so `<img src=x onerror=…>` in an answer renders as visible characters. The protection disappears the moment someone uses `dangerouslySetInnerHTML` or a markdown renderer that allows raw HTML. The FAQ needs neither: the answer is plain text with citation markers, split into text nodes and small links.

**Citation markers.** `[S1]` becomes a superscript link to the matching item in the source list (`#cite-S1`), with an accessible name ("Source 1") so a screen reader doesn't just read "1". Only labels that the answer actually cites become links. A stray `[S9]` stays text.

**Source links: an allowlist, not a blocklist.** How React treats a `javascript:` URL in `href` depends on its version, and it isn't a policy you control. The policy is to parse the URL with `new URL`, require `https:`, require the hostname to *equal* an approved host (so `support.northbank.example.evil.example` fails), and refuse credentials (`user:pass@`) and non-default ports. Then render the re-serialised `url.href`, so the link is exactly what was checked. Anything else is shown as text with a note, never as a link. The API already returns only governed sources. The UI check is defence in depth against a misconfigured index, a compromised loader or an injected citation.

**Opening sources.** `target="_blank"` with `rel="noopener noreferrer"` stops the opened page from reaching back through `window.opener`, and doesn't leak the FAQ's URL. An answer is a good reason to keep the user's place.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Responsible AI in Azure workloads](https://learn.microsoft.com/en-us/azure/well-architected/ai/responsible-ai) · guide · about 20 min · alongside this step. Explains why an answer should link the sources it used, and how to show them without overwhelming the user.
> - [azure-search-openai-javascript sample](https://github.com/Azure-Samples/azure-search-openai-javascript) · sample · about 30 min · to go deeper. A reference chat front end that renders citations and supporting content beside each answer.
<!-- learn:end -->

## Check questions

```question
prompt: An answer contains <img src=x onerror="alert(1)">. Why is it harmless in this UI, and what would make it dangerous?
answer: React renders it as text, so the browser never parses it as HTML. dangerouslySetInnerHTML, or a markdown renderer that allows raw HTML, would turn it into a live element with a script handler.
explanation: >-
  Keep answers as text plus small structured parts (citation markers). If rich formatting is ever needed, use a
  sanitiser with a strict allowlist.
```

```question
prompt: Why compare the hostname for equality with an allowlist instead of checking that the URL contains "support.northbank.example"?
answer: A substring check accepts https://support.northbank.example.evil.example/ and https://evil.example/support.northbank.example. Exact host equality after parsing the URL accepts only the approved host.
explanation: >-
  Parse, then compare structured fields (protocol, hostname, credentials, port), and render the re-serialised URL.
```

```question
prompt: A citation's sourceUri is javascript:alert(1). What should the UI render?
options:
  - The title as text with a note that the link is not shown
  - A link, because React handles javascript URLs itself
  - Nothing at all, hiding that a source existed
  - A link with rel="noopener"
answer: The title as text with a note that the link is not shown
explanation: >-
  React's handling of javascript: URLs is version-dependent, not a security policy. Refuse anything that fails
  the allowlist, and keep the source visible as text so the answer's grounding stays honest.
```

```question
prompt: Why give each citation marker an aria-label such as "Source 1"?
answer: A superscript "1" read aloud is meaningless; the accessible name tells screen-reader users that it is a link to a source, and the target id takes them to it.
explanation: >-
  Accessibility basics continue in step 9.3 (The FAQ screen: states and accessibility): labels, live regions, alerts and focus.
```

```question
prompt: The API only returns governed sources. Why check URLs again in the browser?
answer: Defence in depth. A misconfigured index, a compromised loader or an injected citation could put a foreign or hostile URL in a response; the browser check is the last place to stop it before a user clicks.
explanation: >-
  Same principle as Module 6: each layer assumes the one before it might have failed.
```

## Hands-on

Implement in `index.tsx`:

- `safeSourceUrl(raw, allowedHosts)`: https only, exact host, no credentials or port, re-serialised.
- `splitAnswer(text, labels)`: text and citation parts.
- `AnswerText({ text, citations })`: text nodes, plus citation links with accessible names.
- `CitationList({ citations })`: a numbered list. Allow-listed links open safely in a new tab, and everything else is text.

The component tests use testing-library in jsdom. Hostile HTML in an answer must stay text, and `javascript:`, `data:`, look-alike hosts, credentials and odd ports must never become links.

## Recap and next

You can render model and index output in React without XSS, turn citations into accessible links, and allow-list source URLs properly. **Next:** step 9.3 (The FAQ screen: states and accessibility) builds the whole FAQ screen: asking, streaming, "I don't know", loading and errors.
