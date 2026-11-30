# PII detection and redaction

> **Cost notice.** This step is offline: it uses deterministic fakes, makes no Azure or model calls and costs nothing.

## Concept

Support agents paste customer emails, card numbers and account details into the assistant. Each copy that leaves your boundary — to a model provider, a prompt log, a trace, an evaluation dataset, a cache — is a new place personal data must be governed, retained and deleted under GDPR and PCI DSS. The cheapest control is to **not send it**: detect PII before the prompt is built and before anything is logged.

Why a senior engineer cares: Northbank's governance stops unapproved content reaching the model. PII redaction stops customer data reaching it, and stops it reaching every log, trace and cache along the way (steps A2.6 and A2.7).

## Theory

Detection is a precision/recall trade-off:

- **Patterns** find candidates (`\d{13,19}` matches card numbers — and order IDs).
- **Checksums** cut false positives: card numbers pass the **Luhn** check; IBANs pass **ISO 13616 mod-97**. A reference number that fails the checksum is left alone.
- **Windows, not greedy matches**: a greedy `\d{13,19}` swallows "12 4111 1111 1111 1111" as one 18-digit number that fails Luhn, and the real card leaks. Trying every digit-group-aligned window of 13–19 digits finds it.
- **Overlaps** are resolved so one value is not redacted twice (a Luhn-valid number that is also an email's local part is one email).

Redaction uses **typed, reversible placeholders** — `[EMAIL_1]`, `[CARD_1]` — so the model can still reason ("refund to [IBAN_1]") and your backend can **restore** the values in the final answer for the authorised user. The placeholder → value mapping stays server-side, in memory for the request; it must never be logged or sent to the model.

Regex detectors miss names, addresses and free-text identifiers; production systems add an NER service (for example Azure AI Language PII detection) on top. Card windows start and end at digit-group boundaries, so a card with other digits glued on without a separator (`124111111111111111`) is still missed. The National Insurance pattern accepts prefixes HMRC never issues, and text that already contains something like `[EMAIL_1]` would collide with generated placeholders (a per-request nonce in the placeholder, such as `[EMAIL_1_x7f]`, avoids that). All values in this step are synthetic or public test values: `QQ` is HMRC's example NI prefix.

**In production.** Measure detector precision and recall on a labelled set of synthetic support tickets, add names via an NER model, and decide what to do with PII the model *generates* (scan the output too). Consider format-preserving tokenisation when downstream systems need valid-looking values.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [What is PII detection in Azure Language?](https://learn.microsoft.com/en-us/azure/ai-services/language-service/personally-identifiable-information/overview) · doc · about 15 min · alongside this step. A managed detector with entity categories, confidence scores and redaction policies, to compare with the pattern-based detector built here.
<!-- learn:end -->

## Check questions

```question
prompt: "Legal asks you to guarantee that no customer PII reaches the model provider or your logs. What do you build, what can you honestly promise, and how do you measure it?"
answer: "Detect and redact before prompts and logs, using patterns with checksums and NER for names and addresses, plus allow-listed logs. Promise measured recall on a labelled set and named gaps, not a guarantee. Cover traces, caches and data residency too."
explanation: >-
  "Guarantee" needs careful wording: regex and NER both miss things, so report recall and keep the residual risk visible.
```

```question
prompt: "Why run the Luhn check on a 16-digit candidate?"
options:
  - "To format it"
  - "To cut false positives: order numbers that fail the checksum aren't cards"
  - "To validate the card with the issuer"
  - "Luhn finds names"
answer: "To cut false positives: order numbers that fail the checksum aren't cards"
explanation: >-
  Checksums trade nothing on recall for real cards and remove noise, so placeholders stay meaningful.
```

```question
prompt: "Why use typed, reversible placeholders such as [IBAN_1] instead of deleting the value?"
answer: "The model can still reason about the value (\"refund to [IBAN_1]\"), and the backend restores it in the final answer for the authorised user. The mapping stays server-side and is never logged or sent."
explanation: >-
  Add a per-request nonce to placeholders so text that already contains [EMAIL_1] can't collide.
```

## Hands-on

Implement in `index.ts` (the regexes in `PATTERNS` and the card window generator `cardCandidates` are given):

- `luhnValid(value)` — remove spaces and dashes; require 13–19 digits; from the rightmost digit, double every second digit (subtract 9 if > 9); valid when the sum is divisible by 10.
- `ibanValid(value)` — remove spaces, upper-case; require `^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$`; move the first four characters to the end, replace letters with numbers (A = 10 … Z = 35) and check the number mod 97 equals 1 (compute the remainder digit by digit to avoid overflow).
- `detectPii(text)` — every pattern match that passes its `valid` check, plus every `cardCandidates(text)` window that passes `luhnValid` (type `"card"`), as `{ type, start, end, value }`; sort by `start`, longer spans first on ties, and drop any span that starts before the previous kept span ends.
- `redact(text)` → `{ text, mapping, counts }` — placeholders `[TYPE_n]` numbered per type in order of first appearance; a repeated value reuses its placeholder; `counts` is the number of **distinct** values per type.
- `restore(text, mapping)` — replace placeholders found in `mapping`; leave unknown ones untouched.

## Recap and next

You can detect PII with patterns, windows and checksums, resolve overlaps, redact with reversible typed placeholders and state the limits honestly. **Next:** step A2.3 (Prompt-injection defences and a red-team harness) defends against prompt injection and measures what gets through.
