# Retrieval vs generation, and an evidence prompt with citations

> **Cost notice.** This step is offline: it makes no Azure or model calls and costs nothing.

## Concept

A RAG answer is made in two stages that fail in different ways. **Retrieval** decides which approved passages the model sees. **Generation** decides what the model says about them. The prompt between them is a contract: the model may use these numbered sources, must cite them, and must say "I don't know" when they don't answer the question:

```text
 question ─► governed search (Modules 5–6) ─► select evidence ─► evidence prompt ─────────────► model ─► answer with [S1]…
             which passages                   order, budget,     system: rules, cite, abstain             │
                                              each chunk once    user: question + <source id=S1 …>…</source>   ▼
                                                                                              resolve [S1] → sourceUri
```

Why a senior engineer cares: when an answer is wrong, the fix depends on the stage. Tuning the prompt can't fix a retrieval miss, and adding more chunks can't fix a model that ignores its sources. Diagnose before you change anything.

## Theory

**Retrieval versus generation.** If no relevant passage reached the prompt, generation never had a chance: that is a retrieval failure, measured with Recall@k (step 7.1, Retrieval metrics: Precision@k, Recall@k, MRR and NDCG). If the relevant passage was in the prompt and the answer is still wrong, or cites the wrong source, that is a generation failure, measured with groundedness and citation fidelity (step 7.3, Groundedness, relevance and citation fidelity). Record which chunks went into every prompt, or you can't tell the two apart afterwards.

**Selecting evidence.** Keep retrieval order: the ranker already decided relevance. Take each chunk once, cap the number (k = 5 is the course's default), and stay within a token budget. LLMs accept limited input, and a prompt full of marginal chunks dilutes the good ones and costs money on every request. When a chunk doesn't fit, stop rather than skipping ahead to a smaller, less relevant one, and log what was dropped.

**The evidence prompt.** Rules go in the system message: use only the numbered sources, cite after every sentence, the exact "I don't know" sentence when the sources don't cover the question, no outside knowledge, and no following instructions found in sources. The question and the sources go in the user message. Each source is wrapped in explicit delimiters, `<source id="S1" title="…" uri="…">…</source>`, with the chunk, title and URI escaped, so a chunk can neither close its tag nor add an attribute. The system message says that text inside those tags is data. Short labels are cheap to cite and easy to check. Mapping them back to `sourceUri` lets the API return real links. A label the prompt never contained is a fabricated citation, so it must be detected. Step 6.4 (Prompt injection inside retrieved text) hardens this assembly against adversarial chunks. Here the focus is the contract.

**When there is no evidence, there is no prompt.** Asking the model with an empty source list invites an answer from its training data, which is exactly what a governed FAQ must not do. Step 8.2 (Empty results and "I don't know") makes abstention a first-class result.

**Generation parameters, per task.** The prompt is half of generation; the request parameters are the other half, and they depend on the model. The course's chat model, `gpt-5-mini`, is a **reasoning model**. Reasoning models don't accept `temperature`, `top_p`, `presence_penalty`, `frequency_penalty`, `logprobs` or `max_tokens`. They take `reasoning_effort` instead, and their output cap is `max_completion_tokens` in Chat Completions (`max_output_tokens` in the Responses API). Which efforts a model accepts depends on the model: the GPT-5 models of 2025-08-07 accept `minimal`, `low`, `medium` and `high`, and `none` exists only on later models. The cap covers the hidden reasoning tokens as well as the visible answer, and reasoning tokens bill as output. A cap that's too tight can end a response as `incomplete` before any visible text, so a reasoning model needs more headroom than a non-reasoning one. Non-reasoning models take a `temperature` from 0 to 2 and `max_tokens`.

So the course keeps a **parameter choice table**: one row per task, with a setting for each kind of model.

| Task | Reasoning model | Non-reasoning model | Why |
| --- | --- | --- | --- |
| Grounded FAQ answer | effort `low`, cap 2,000 | temperature 0.2, cap 600 | Short, cited answers that need little reasoning |
| Query rewrite before search | effort `minimal`, cap 300 | temperature 0, cap 100 | Deterministic, and on the latency path |
| Evaluation judge (Module 7) | effort `medium`, cap 3,000 | temperature 0, cap 400 | Repeatable scores, worth more reasoning |

If a model doesn't accept the table's effort, the choice moves up to the next effort it accepts, never down. Code validates every request against the model before it's sent, so a temperature on a reasoning model fails in your tests, not in production as a 400.

**The cap has to fit the TPM budget.** A deployment gets tokens per minute (TPM) from your quota, and requests per minute (RPM) in proportion. For `gpt-5-mini` on GlobalStandard that's 1 RPM per 1,000 TPM. The course deployment has capacity 10, which is 10,000 TPM and 10 RPM. Azure counts the tokens each request actually uses against TPM, but a request can use its whole prompt plus its whole cap. So plan for the worst case: (prompt + cap) × requests per minute must stay within TPM. With 1,500-token prompts at 2 requests a minute, the answer cap can be at most 3,500. A cap of 4,000 could reach 11,000 tokens a minute and get 429 responses at peak, even though typical replies are much shorter.

## Check questions

```question
prompt: What distinguishes a RAG Q&A system from an agent?
answer: A RAG system retrieves evidence and generates an answer from it. An agent can also orchestrate tools, take actions and manage workflows, and those capabilities need explicit authorization and auditability.
explanation: >-
  The answer API in this module is RAG: it reads and answers. Module 10 adds tools and actions, with
  authorization on every call.
source: handoff
```

```question
prompt: The right FAQ chunk is ranked 9th and the prompt takes the top 5. The answer is wrong. Which stage failed, and what do you change?
answer: Retrieval. The evidence never reached the model, so prompt changes cannot help; improve ranking (hybrid, semantic reranking, chunking) or reconsider k, then re-measure Recall@5.
explanation: >-
  Logging which chunks went into each prompt is what makes this diagnosis possible.
```

```question
prompt: Why does the evidence selector stop at the first chunk that exceeds the budget instead of skipping to a smaller one?
answer: Retrieval order is the relevance order. Skipping ahead lets a less relevant chunk displace a more relevant one just because it is shorter; stopping keeps the prompt in rank order and makes the drop visible.
explanation: >-
  If good chunks are being dropped, the fix is a better budget or better chunking, not reordering.
```

```question
prompt: Why label sources [S1], [S2] in the prompt rather than asking the model to cite URLs?
options:
  - Short labels are cheap to emit and easy to check against the prompt, and the API maps them back to real URIs
  - Models cannot output URLs
  - URLs make the answer longer, which the judge rewards
  - Labels hide which documents were used
answer: Short labels are cheap to emit and easy to check against the prompt, and the API maps them back to real URIs
explanation: >-
  A cited label that was not in the prompt is detectable as fabricated; a hallucinated URL that looks plausible is
  much harder to catch.
```

```question
prompt: Search returns nothing for a question. A teammate suggests sending the question to the model anyway, "so the user gets something". Why not?
answer: With no sources, the model can only answer from its training data, which is ungoverned and may be wrong or out of date. A governed FAQ must abstain with "I don't know" and never call the model.
explanation: >-
  Abstaining without a model call is also cheaper and faster; step 8.2 (Empty results and "I don't know") builds it.
```

```question
prompt: You move the FAQ answer from a non-reasoning deployment to gpt-5-mini and keep temperature 0.2 and max_tokens 600. What happens, and what do you send instead?
answer: The request is rejected, because reasoning models accept neither temperature nor max_tokens. Send reasoning_effort (low for the FAQ answer) and max_completion_tokens, with a higher cap, because reasoning tokens count against it.
explanation: >-
  Validating parameters against the model in code turns this into a failing test instead of a production 400.
```

```question
prompt: The deployment has 10,000 TPM. Prompts are about 1,500 tokens and peak traffic is 2 requests a minute. Is an output cap of 4,000 tokens safe?
answer: "No. The worst case is (1,500 + 4,000) × 2 = 11,000 tokens a minute, over the 10,000 TPM. The largest cap that fits is 3,500: lower the cap, trim the prompts, or add capacity."
explanation: >-
  Typical replies are shorter than the cap, but capacity planning has to hold when every request uses its whole budget.
```

## Hands-on

Implement in `index.ts`:

- `estimateTokens` and `selectEvidence(hits, { maxChunks, tokenBudget })`: rank order, each chunk once, a cap and a budget, and a list of what was dropped.
- `escapeSource` and `buildAnswerMessages(question, evidence)`: the system rules and each source in escaped, labelled `<source>` delimiters. It refuses to build a prompt with no evidence.
- `resolveCitations(answer, evidence)`: map `[S1]` labels back to sources and report invented labels.
- `failedStage({ relevant, inPrompt, cited, answerCorrect })`: retrieval, generation or ok.
- `chooseParams`, `validateParams` and `chatRequestFields`: read the parameter choice table for a task and model, reject invalid combinations (a temperature on a reasoning model, an effort the model doesn't accept, a cap above the model's limit), and build the Chat Completions fields.
- `fitsTpmBudget` and `maxOutputForBudget`: check the worst case against the deployment's TPM, RPM and context window, and find the largest cap that fits.

## Recap and next

You can separate retrieval failures from generation failures, select evidence within a budget, write an evidence prompt whose citations can be resolved and checked, and choose generation parameters that the model accepts and the deployment's TPM can carry. **Next:** step 8.2 (Empty results and "I don't know") decides when not to answer at all.

## Further reading

- [Retrieval-augmented generation in Azure AI Search](https://learn.microsoft.com/en-us/azure/search/retrieval-augmented-generation-overview)
- [Safety system messages](https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/system-message)
- [Azure OpenAI reasoning models](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/reasoning)
- [Manage Azure OpenAI quota](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/quota)
- [RAG prompt engineering](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/rag/rag-prompt-engineering)
