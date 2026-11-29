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

## Check questions

```question
prompt: What distinguishes a RAG Q&A system from an agent?
answer: A RAG system retrieves evidence and generates an answer from it. An agent can also orchestrate tools, take actions and manage workflows, and those capabilities need explicit authorization and auditability.
explanation: >-
  The answer API in this module is RAG: it reads and answers. Module 10 (planned) adds tools and actions, with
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

## Hands-on

Implement in `index.ts`:

- `estimateTokens` and `selectEvidence(hits, { maxChunks, tokenBudget })`: rank order, each chunk once, a cap and a budget, and a list of what was dropped.
- `escapeSource` and `buildAnswerMessages(question, evidence)`: the system rules and each source in escaped, labelled `<source>` delimiters. It refuses to build a prompt with no evidence.
- `resolveCitations(answer, evidence)`: map `[S1]` labels back to sources and report invented labels.
- `failedStage({ relevant, inPrompt, cited, answerCorrect })`: retrieval, generation or ok.

## Recap and next

You can separate retrieval failures from generation failures, select evidence within a budget, and write an evidence prompt whose citations can be resolved and checked. **Next:** step 8.2 (Empty results and "I don't know") decides when not to answer at all.

## Further reading

- [Retrieval-augmented generation in Azure AI Search](https://learn.microsoft.com/en-us/azure/search/retrieval-augmented-generation-overview)
- [Safety system messages](https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/system-message)
