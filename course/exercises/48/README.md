# Empty results and "I don't know"

> **Cost notice.** This step is offline: the model is a fake that counts its calls, and nothing is billed.

## Concept

The most expensive answer a bank's FAQ can give is a confident one with no evidence behind it. A grounded API therefore has three outcomes, not one: answer with citations, abstain because retrieval found nothing usable, or abstain because the model, given the sources, says they don't cover the question:

```text
 hits ──► none? ─────────────────────► abstain "no-results"        (no model call)
      └─► top reranker score < 2? ───► abstain "low-relevance"     (no model call)
      └─► prompt the model ──► reply is the I-don't-know sentence? ─► abstain "model-abstained"
                           └─► otherwise ─────────────────────────────► answer (checked in steps 8.3–8.4)
```

Why a senior engineer cares: abstention is a product feature with its own metrics. Too little and the system invents answers. Too much and it refuses questions it could answer, and users stop trusting it.

## Theory

**Decide before the model when you can.** No results is the clear case, and with governance filters it is common: the 2027 draft rate and the retired paper-statement fee are invisible by design. Calling a model with an empty source list invites it to answer from training data, so don't call it. The decision is also free and instant.

**Relevance thresholds.** A search almost always returns *something*, so "any hits" is not evidence. The semantic ranker's `@search.rerankerScore` (0–4, step 5.3 (Semantic ranker: reranking, captions and answers)) is a calibrated relevance judgement. Microsoft describes 2 as "somewhat relevant", which makes it a reasonable starting threshold on the top hit. BM25 and RRF scores aren't calibrated across queries, so don't threshold them for abstention. If the query didn't use the semantic ranker, the policy has no basis for a decision, so it refuses to guess. Tune the threshold on the development set (step 7.2, Building a labelled evaluation set) by measuring both kinds of error.

**The model's own abstention.** Even with relevant-looking sources, the answer may not be there: the sources talk about overdraft fees, but the question asks about interest-free periods. The prompt (step 8.1, Retrieval vs generation, and an evidence prompt with citations) asks for one exact sentence in that case, and the API recognises it and returns a structured abstention, not a hedge. "I don't know the exact rate, but it's probably about 40%" is an answer, and an ungrounded one.

**Measuring it.** Label unanswerable questions (step 7.2, Building a labelled evaluation set). **Abstention recall** is the share of unanswerable questions declined, and its failure is invention. **Abstention precision** is the share of abstentions that were right. **Over-refusal** is the share of answerable questions declined. A system that always abstains has perfect recall and is useless, which is why you report all three.

**The user experience.** "I don't know" should still help. The React app (Module 9) can offer a search link or a route to a human, but the API's job is to say clearly that it has no approved answer.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [RAG prompt engineering](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/rag/rag-prompt-engineering) · guide · about 25 min · alongside this step. Covers grounding instructions, how a prompt handles missing or conflicting context, and common anti-patterns.
<!-- learn:end -->

## Check questions

```question
prompt: Why should the API abstain without calling the model when search returns no results?
answer: With no sources, the model can only answer from training data, which is ungoverned and possibly wrong or out of date. Not calling it also saves cost and latency.
explanation: >-
  "Empty results" is a normal outcome in a governed index; handling it explicitly is part of the contract.
source: handoff
```

```question
prompt: Why threshold on the semantic ranker's reranker score rather than on the BM25 or hybrid score?
answer: The reranker score is a 0–4 relevance judgement with a consistent meaning across queries; BM25 and RRF scores depend on the query and corpus and are not comparable between queries.
explanation: >-
  A threshold only works on a calibrated scale. Without reranker scores, the policy refuses to guess.
```

```question
prompt: The model replies "I don't know the exact fee, but it's usually around 5 pounds." How should the API treat it?
options:
  - As an answer, and an ungrounded one that the citation and number checks should reject
  - As an abstention, because it starts with "I don't know"
  - As a valid answer, because it is cautious
  - As an error that is retried until the model gives a number
answer: As an answer, and an ungrounded one that the citation and number checks should reject
explanation: >-
  Only the exact abstention sentence is an abstention. Hedged guesses are the failure that abstention exists to
  prevent.
```

```question
prompt: Abstention recall is 1.0. Why is that not enough to call the abstention policy good?
answer: A system that refuses everything also has recall 1.0. Over-refusal (answerable questions declined) and abstention precision show whether it still answers what it can.
explanation: >-
  Tune the threshold on the development set by looking at both kinds of error together.
```

```question
prompt: A colleague proposes lowering the abstention threshold so the FAQ "answers more". What do you ask for before agreeing?
answer: Measurements on the labelled set at both thresholds. Lowering it should reduce over-refusal; check how much it reduces abstention recall (more invented answers) and whether groundedness drops.
explanation: >-
  The CI gate from step 7.4 (Evaluation as a CI quality gate) can hold abstention recall as a critical metric while the threshold is tuned.
```

## Hands-on

Implement in `index.ts`:

- `shouldAbstain(hits, policy)`: `no-results`, `low-relevance` on the top hit's reranker score, or `null`. It refuses to decide without reranker scores.
- `abstention(reason)` and `isModelAbstention(text)`: one fixed sentence, and exact recognition of it.
- `answerOrAbstain(question, hits, model, policy)`: no model call when retrieval says abstain. Otherwise one call, respecting the model's own abstention.
- `abstentionMetrics(results)`: abstention recall, precision and over-refusal.

## Recap and next

You can make "I don't know" a first-class result, decide it before the model where possible, recognise the model's own abstention, and measure abstention from both sides. **Next:** step 8.3 (Zod validates structure, not truth) validates what the model returns, and shows what validation can't tell you.
