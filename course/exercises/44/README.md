# Groundedness, relevance and citation fidelity

> **Cost notice.** This step is offline. The judge is a deterministic fake model, so nothing is billed and nothing calls a network.

## Concept

Retrieval metrics say whether the right evidence reached the prompt. Answer metrics say what the model did with it. Two questions must be asked separately, because an answer can pass one and fail the other:

```text
                         grounded in the evidence          not grounded
 answers the question    ✓ the goal                        relevant but ungrounded: "an unarranged overdraft
                                                           costs 15 pounds a day [E1]" (E1 says it is free)
 off-topic               grounded but off-topic: a         neither
                         correct ISA fact for an
                         overdraft question
```

Why a senior engineer cares: users notice irrelevant answers and complain. Ungrounded answers sound right and do damage quietly, especially in a bank. You need a check for each, and a way to know how sure the score is.

## Theory

**Groundedness** is precision against the evidence: does the answer say anything the passages don't support? **Relevance** is about the question: does the answer address it directly and completely? Foundry's built-in evaluators make the same split. **Groundedness** scores a response against its context, **Relevance** scores it against the query, and **Response Completeness** (preview) measures the recall side against a ground-truth answer. Each returns 1 to 5, with a default pass threshold of 3. **Groundedness Pro** (preview) is a true/false check backed by Azure AI Content Safety.

**Citation fidelity, deterministically.** When the answer cites passages by id (`[E1]`), you can check much of it without a model. Split the answer into sentence-level claims. A claim with no citation is *uncited*. A citation to an id the prompt never contained is *unknown*, which is a sure sign of a fabricated citation. Every number in a claim must appear in the cited passage, because "20,000" becoming "25,000" is the error that matters most in finance. Most of the claim's content words must appear there too. This check is cheap, explainable and stable, so it can run on every request in production. It is also crude: it misses paraphrased support and can't see negation flipped ("no fee" and "a fee" share their words), so it is one signal, not the verdict.

**LLM-as-judge.** A model with a tight rubric can grade relevance and paraphrased groundedness at scale, but it is a measuring instrument with known biases:

- **Position bias.** In pairwise comparisons, judges favour whichever answer appears first (or second). Ask in both orders, and count only consistent verdicts. An inconsistent pair is a tie.
- **Verbosity bias.** Longer answers tend to score higher. State in the rubric that length isn't quality, and probe it: pad a response with irrelevant text and check that the score doesn't rise.
- **Self-preference and drift.** A judge may favour answers from its own model family, and changes when the judge model is updated. Pin the judge version and calibrate it against a human-labelled sample (the kappa from step 7.2 (Building a labelled evaluation set)).
- **Format failures.** Ask for strict JSON and treat anything else as an error, never as a guessed score.

Keep one metric per prompt, so a judge asked for groundedness isn't also grading relevance.

**How sure is the score?** With 20 questions, one answer moves the mean by 5 points. A **bootstrap confidence interval** resamples the per-question scores with replacement thousands of times and reads the spread of the resampled means. It needs no distributional assumptions and works for any metric. Seed it, so the same scores always give the same interval in CI. A wide interval is information: it says to add questions before believing a small difference.

## Check questions

```question
prompt: An answer says "An unarranged overdraft costs 15 pounds a day [E1]", and E1 says there is no fee. Which property fails, and which one passes?
answer: Groundedness fails (the claim contradicts its cited evidence); relevance passes (it addresses the question asked).
explanation: >-
  Relevant but ungrounded is the dangerous combination: it reads like a good answer. Only a check against the
  evidence catches it.
source: handoff
```

```question
prompt: Every sentence of an answer is supported by the passages it cites, but the user asked about overdrafts and the answer is about ISAs. What does each check report?
answer: Citation fidelity and groundedness report full marks; relevance reports a failure. Grounded is not the same as useful, so relevance needs its own check.
explanation: >-
  This is why groundedness and relevance are scored separately, by Foundry's evaluators and by your own harness.
source: handoff
```

```question
prompt: A pairwise judge prefers answer A when A is shown first, and answer B when B is shown first. What should the harness record?
options:
  - A tie, because the verdict depends on position, not on the answers
  - A win for A, because it was shown first in the main run
  - A win for whichever answer is longer
  - An error that stops the evaluation
answer: A tie, because the verdict depends on position, not on the answers
explanation: >-
  Asking in both orders and counting only consistent verdicts removes position bias from the result instead of
  hiding it.
```

```question
prompt: What can a deterministic citation-fidelity check prove, and what can it not?
answer: "It proves that claims cite passages that exist and that their numbers and most of their words appear there. It cannot prove meaning: paraphrased support looks unsupported, and a flipped negation can look supported."
explanation: >-
  Use it as a cheap, always-on signal, with an LLM judge or a human sample for meaning. Like zod validation of the
  answer's structure, it proves form, not truth.
source: handoff
```

```question
prompt: Groundedness is 0.82 on 20 questions, with a 95% bootstrap interval from 0.65 to 0.95. A change gives 0.86. Is it better?
answer: You can't tell. The difference is well inside the interval, so it is consistent with noise; you need more questions or a paired comparison (step 7.4, Evaluation as a CI quality gate) before calling it an improvement.
explanation: >-
  The interval turns "it went up" into "how much would it move by chance", which is the question that matters.
```

## Hands-on

Implement in `index.ts`:

- `splitClaims`, `numbersIn`, `contentWords`, `checkClaim` and `citationFidelity`: the deterministic checker, with uncited, unknown-citation, number and word-overlap rules.
- `judgePrompt`, `parseScore` and `judge`: one rubric per metric, strict JSON, and the pass threshold of 3.
- `pairwise`: both orders, with a tie when the verdict depends on position.
- `verbosityProbe`: detect a judge that rewards padding.
- `bootstrapMeanCI`: a seeded percentile interval. `mulberry32` is provided.

The tests use fake models: an overlap judge, a judge that always says FIRST, a judge that loves length, and a steady one. They also cover both quadrants of relevant but ungrounded, and grounded but off-topic.

## Recap and next

You can tell groundedness from relevance, check citation fidelity deterministically, use an LLM judge while controlling its position and verbosity biases, and put a confidence interval on a score. **Next:** step 7.4 (Evaluation as a CI quality gate) turns these numbers into a CI quality gate that blocks a regression and doesn't block noise.

## Further reading

- [Foundry RAG evaluators: Groundedness, Relevance, Response Completeness (preview), Groundedness Pro (preview)](https://learn.microsoft.com/en-us/azure/foundry/concepts/evaluation-evaluators/rag-evaluators)
- [Observability in generative AI: deterministic and AI-assisted (judge model) evaluators](https://learn.microsoft.com/en-us/azure/foundry/concepts/observability)
