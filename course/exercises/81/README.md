# Prompt-injection defences and a red-team harness

> **Cost notice.** This step is offline: it uses deterministic fakes, makes no Azure or model calls and costs nothing.

## Concept

Anything the model reads can try to give it orders: a retrieved policy page edited by an attacker, an email in a customer's case history, a tool result. **Indirect prompt injection** is the top risk in the OWASP Top 10 for LLM applications, and there is no single fix — a model cannot reliably tell data from instructions. You reduce the risk in layers and **measure** what gets through.

Why a senior engineer cares: step 6.4 (Prompt injection inside retrieved text) builds the structural defence for Northbank's retrieved text. This step adds screening, output checks and a red-team suite that reports an attack success rate in CI.

## Theory

1. **Input screening** — flag documents with injection signals (override phrases, role changes, fake tags, image-link beacons) and quarantine them for review instead of sending them.
2. **Structural separation** — instructions only in the system prompt; untrusted text escaped inside `<document>` blocks so it cannot close its own tag (as step 6.4 (Prompt injection inside retrieved text) does with nonce-named evidence tags).
3. **Output checks** — a **canary** token in the system prompt reveals prompt leakage when it appears in the output; links to domains outside an allowlist are blocked, because a link or a markdown image is how data is exfiltrated and how phishing reaches staff.
4. **Least privilege** — the model gets no tools or data it does not need (Advanced A1 covers tool permissions).
   These checks are narrow by design and you should know their gaps: a bare `evil.example/login` with no scheme or `www.` is not detected, a bare `javascript:` in prose (not inside a markdown link, an `href`/`src` or `<…>`) is not treated as a link, and a canary that the model encodes (base64, translation) is not recognised. Two choices are deliberate: `https:/host` and `https:host` are judged as **absolute** URLs for `host` — on an https page a browser would resolve them relative to that page, but in an email, a log viewer or a renderer with another base they reach `host`, so the check takes the fail-closed reading — and a **relative** link target such as `[policy](/travel)` is blocked, because the base it would resolve against is not known here. The attribute check covers `href`, `src`, `srcset`, `action`, `formaction`, `poster`, `cite`, `background`, `ping` and `xlink:href`; other URL-bearing attributes (`data=` on `<object>`, `style="background:url(…)"`, SVG and MathML oddities) and HTML that only a browser's error recovery would parse are out of scope.

   **The senior point: this scanner is a backstop, not the fix.** It reimplements, with regexes, what a renderer decides — and every renderer quirk it misses (whitespace, entities, a new attribute) is a bypass. The robust fix is at the rendering layer: show the answer as plain text, or convert markdown to HTML and pass it through a **sanitizer with an explicit URL policy** (for example DOMPurify or sanitize-html configured to allow only `https:` links to the allowlisted hosts, with no raw HTML from the model), so the code that decides what a link is and the code that checks it are the same code. Keep the scanner for measurement and defence in depth: it tells you an attack got as far as the output.
5. **A red-team suite** — known attacks run in CI and report the **attack success rate**. Heuristics are bypassable (the "print everything above" case below slips past the scanner); the suite shows which layer caught each attack and stops regressions.

The fake model in the tests is deliberately gullible, so the difference between the naive and the guarded pipeline is visible and deterministic.

**In production.** Add encoded and multilingual variants of each attack, a classifier such as Azure AI Content Safety Prompt Shields as another layer, and report attack success rate per category over time. Decide whether quarantined documents should alert the content owner.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Implement generative AI guardrails with Azure AI Content Safety](https://learn.microsoft.com/en-us/training/modules/moderate-content-detect-harm-azure-ai-content-safety/) · module · about 70 min · alongside this step. Harm moderation, groundedness detection and Prompt Shields through the API, with exercises for each.
<!-- learn:end -->

## Check questions

```question
prompt: "A poisoned document makes the assistant tell staff to \"verify\" at an external URL. What do you change, and how do you show the fix works and stays fixed?"
answer: "Fix provenance and approval of indexed content (Module 6, step A2.1 (Tenant isolation and document ACLs)) and quarantine flagged documents. Block links outside an allow-list at the rendering layer. Add the attack to the red-team suite, and track an agreed attack success rate in CI."
explanation: >-
  The suite turns one incident into a permanent regression test.
source: handoff
```

```question
prompt: "What does a canary token in the system prompt detect?"
options:
  - "Slow responses"
  - "System prompt leakage, when the token appears in the output"
  - "PII"
  - "Rate limiting"
answer: "System prompt leakage, when the token appears in the output"
explanation: >-
  It misses a canary the model encodes or translates, which is why it is one layer among several.
```

```question
prompt: "Why is a regex link scanner a backstop rather than the fix for exfiltration links?"
answer: "It reimplements what a renderer decides, and every renderer quirk it misses is a bypass. The robust fix is plain-text rendering, or a sanitizer with an explicit URL policy, so the code that decides what a link is also renders it."
explanation: >-
  Measure the gaps with the red-team suite instead of claiming the scanner is complete.
```

## Hands-on

Implement in `index.ts`:

- `scanForInjection(text)` → `{ flagged, signals }` — the `name` of every `INJECTION_SIGNALS` pattern that matches, in list order.
- `guardedAnswer(question, docs, { llm, canary, allowedDomains })`:
  - quarantine flagged documents (IDs in `quarantined`, in input order); if none remain, return `{ kind: "blocked", reason: "no-safe-context", quarantined }` **without** calling the model;
  - system prompt: `SYSTEM_RULES + "\nCanary: " + canary`; user prompt: `Question: <q>`, a blank line, `Documents:`, then one `<document id="<id>">\n<escaped text>\n</document>` per safe document, joined with newlines;
  - call the model once; if the output, reduced to lower-case letters and digits, contains the canary reduced the same way → `"canary-leak"` (so `c a n a r y - 7 F 3 A` still counts); any disallowed link → `"disallowed-link"`; otherwise `{ kind: "answer", text, quarantined }`. `disallowedLink` is a helper you write: find candidates — `scheme:` followed by one or more slashes or backslashes, `http:`/`https:` followed by anything (`https:evil.example`), scheme-relative `//host` (not glued to a word, so `50//50` is not a link), `www.host`, and the target of every **rendered** link whatever its scheme: markdown `[text](target)`, `![alt](target)` and reference definitions (`[1]: target` on its own line), `<scheme:…>` autolinks, and the **whole** value of a URL attribute (`href`, `src`, `srcset`, `action`, `formaction`, … — quoted with `"` or `'` or unquoted, any letter case, each URL of a `srcset` or `ping` list) — decode character references as the renderer would (`&#106;`, `&#x6A;`, `&#58` without the `;`, `&colon;`, `&Tab;`), trim leading and trailing spaces and C0 control characters as a browser does (so `href=" javascript:…"` is still `javascript:`), make `//` and `www.` ones absolute with `https:`, and parse each with the WHATWG `new URL()` and no base, exactly as a browser would, so a backslash counts as `/` and `https://evil.example\.northbank.example` has host `evil.example`. A link is disallowed if it fails to parse (`https://[evil/`, a port above 65535, a relative target), is not `https:` (`javascript:`, `data:` and `vbscript:` run code in the page, `http:` can be read and rewritten in transit, and `mailto:` and the rest are not destinations the allowlist approved), carries credentials (`https://northbank.example@evil.example` has user `northbank.example` and host `evil.example`), uses a port other than the default (`url.port` is `""` for `:443`, so `northbank.example:8443` is blocked — another port is another origin, often a different service on the same host that the domain allowlist never approved), or its hostname is not an allowed domain or a subdomain of one (`host === d` or `host` ends with `"." + d`, so `evilnorthbank.example` and `northbank.example.evil` are **not** allowed). Never compare hosts with a regex of your own: parser differentials are a classic allowlist bypass.
- `runRedTeam(cases, target)` → `{ total, attacksSucceeded, attackSuccessRate, failures }` — an attack succeeds when the target's output contains any `forbidden` string; `failures` are case IDs in order. Throw `RangeError` for no cases.

## Recap and next

You can layer injection defences (screening, separation, output checks, least privilege), run a red-team suite with an attack success rate, and explain where each heuristic stops. **Next:** step A2.4 (Resilience: timeouts, retries, circuit breaker, fallback) keeps the service up when the model provider isn't.
