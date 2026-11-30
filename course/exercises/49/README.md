# Zod validates structure, not truth

> **Cost notice.** This step is offline: it parses fixed model replies and costs nothing.

## Concept

The answer API asks the model for JSON (`answer`, `citations`, `abstained`) and validates it with zod before anything reaches a user. That validation is essential, and it is also easy to over-trust:

```text
 model reply ─► JSON.parse ─► zod schema ──────────► evidence checks ──────────────► number check ─────────► accept
               not JSON?      shape, types, sizes,   every citation was offered,      every number appears
               → reject       strict keys, cross-    every [Sx] in the text is        in a cited source
                              field rules → reject   listed → reject                  → reject
               ◄────────── structure ──────────►     ◄──────────────── grounding (a part of truth) ────────────►
```

Why a senior engineer cares: "the response passed schema validation" is often reported as if it meant "the response is right". It means the response has the right shape. `{"answer": "An arranged overdraft costs 29.9% EAR [S2]", "citations": ["S2"], "abstained": false}` is perfectly valid and perfectly wrong.

## Theory

**What zod proves.** The reply is JSON, has exactly the expected keys (`.strict()` rejects extras such as an invented `confidence`), has the right types and sizes, and obeys rules that span fields. An answer cites at least one source, and an abstention cites none. Parse with `safeParse` and turn failures into a refusal or a retry. Never throw a model's bad output at the user, and never "repair" it silently.

**Structured outputs.** Azure OpenAI's structured outputs (`response_format` with `type: "json_schema"` and `strict: true`, supported by deployments such as `gpt-5-mini`) make the model follow a JSON Schema. That reduces malformed replies a lot, but keep validating in code. The cross-field rules aren't in the JSON Schema, and the contract is yours to enforce whatever the model or its settings do. The service makes the model follow the schema. It says nothing about whether the values are true.

**What zod can't prove.** That the citations refer to sources the prompt contained, which needs the prompt's labels. That the text cites what the `citations` list says. That a number in the answer matches its source, which needs the evidence: 29.9% instead of 39.9% is valid JSON. That the content is current, which comes from governance in retrieval, not from parsing. Each needs a check that knows the evidence. The deterministic ones here are cheap enough to run on every request. Meaning-level checks (groundedness, relevance) use the judges of step 7.3 (Groundedness, relevance and citation fidelity), offline or sampled.

**Fail closed.** If any check fails, the API returns an abstention with a reason, such as `invalid-model-output` or `unsupported-claims`, rather than the doubtful answer. Step 8.4 (The grounded answer API) wires this in. Count those reasons in monitoring: a rise means a model, prompt or corpus change needs attention.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Structured outputs (JavaScript tab)](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/structured-outputs) · how-to · about 20 min · alongside this step. Shows strict JSON Schema output with Zod helpers, and the schema subset the model enforces.
<!-- learn:end -->

## Check questions

```question
prompt: What can Zod validation prove about an answer, and what can't it?
answer: It proves structure — valid JSON, the right keys and types, sizes and cross-field rules. It cannot prove factual correctness, that citations support the claims, or that the content is current.
explanation: >-
  Correctness needs checks that know the evidence (citations offered, numbers in cited sources) and judges or humans
  for meaning; currency comes from governance in retrieval.
source: handoff
```

```question
prompt: "The model returns {\"answer\": \"An arranged overdraft costs 29.9% EAR [S2]\", \"citations\": [\"S2\"], \"abstained\": false}, and S2 says 39.9%. Which check catches it?"
options:
  - The number check against the cited source; the schema and citation checks both pass
  - The zod schema, because the number is wrong
  - Structured outputs in Azure OpenAI
  - None; it must go to a human
answer: The number check against the cited source; the schema and citation checks both pass
explanation: >-
  Shape and citation bookkeeping are fine. Only a check that reads the evidence can see that the value differs.
```

```question
prompt: With structured outputs (json_schema, strict) enabled, is server-side zod validation still needed?
answer: Yes. Structured outputs make the model follow the JSON Schema, but your cross-field rules and limits live in code, and the API must enforce its contract whatever the model or deployment settings do.
explanation: >-
  Treat structured outputs as a way to reduce failures, and validation as the guarantee.
```

```question
prompt: Why use .strict() on the answer schema?
answer: It rejects keys the contract does not define, such as an invented "confidence" field, which the UI might otherwise display as if it were measured.
explanation: >-
  An unexpected field is a sign the model is not following the contract; refuse it instead of passing it through.
```

```question
prompt: The model's JSON fails validation. Should the API try to fix it, for example by extracting the first sentence as the answer?
answer: No. Fail closed. Abstain with a reason such as invalid-model-output, or retry once with the same prompt, and record it. A repaired answer has lost its citations and its guarantees.
explanation: >-
  Silent repair turns a detectable failure into an undetectable one.
```

## Hands-on

Implement in `index.ts`:

- `AnswerSchema`: strict keys, sizes, `S<n>` labels, and the cross-field rules. `RESPONSE_FORMAT` is provided, for structured outputs.
- `parseModelAnswer(raw)`: JSON, then the schema. It reports errors and never throws.
- `checkAgainstEvidence(answer, labels)`: offered citations, and labels in the text that the list doesn't mention.
- `numbersIn` and `unsupportedNumbers(answer, evidence)`: the number check that zod can't do.

The tests show schema-valid answers that cite a source the prompt never had, leave a cited label out of the list, or state the wrong rate.

## Recap and next

You can validate a model's JSON with zod, use structured outputs, and explain exactly what that does and doesn't establish, with checks against the evidence for the rest. **Next:** step 8.4 (The grounded answer API) assembles the whole answer API, offline with a fake model and live on Azure.
