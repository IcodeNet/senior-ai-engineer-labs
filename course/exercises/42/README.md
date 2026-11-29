# Retrieval metrics: Precision@k, Recall@k, MRR and NDCG

> **Cost notice.** This step is offline: it makes no Azure or model calls and costs nothing.

## Concept

Step 5.4 (The retrieval bake-off) compared retrieval modes with one number, MRR@5. A senior engineer needs a small vocabulary of metrics, each of which answers a different question about the top k results:

```text
 ranked results (top 5)      a   b   c   d   e        labels: a = 3 (the answer), c = 2, x = 1 (never retrieved)
 relevant?                   ✓   ·   ✓   ·   ·
 Precision@5 = 2/5    how much of what we show is relevant
 Recall@5    = 2/3    how much of what is relevant we found       ← needs every relevant document labelled
 MRR@5       = 1      how soon the first relevant result appears
 NDCG@5      ≈ 0.905  how close the order is to the ideal order, with graded relevance
```

Why a senior engineer cares: in RAG, retrieval is where most wrong answers start. A model can't cite a passage it never received. These metrics tell you whether the right evidence reaches the prompt, before anyone argues about the model.

## Theory

**Precision@k** is the number of relevant results in the top k, divided by k. Divide by k even when fewer results come back, so a system isn't rewarded for returning one lucky hit. In RAG, low precision means the prompt is full of noise that the model must ignore, and costs tokens.

**Recall@k** is the number of relevant results in the top k, divided by *all* relevant documents. It needs ground truth for every relevant document in the corpus, not just for the ones the system happened to return. Recall is the metric that labelling gaps corrupt silently: an unlabelled relevant document makes recall look better than it is. In RAG, recall@k with k equal to the number of chunks you put in the prompt is the ceiling on what the answer can use.

**MRR** (mean reciprocal rank) is 1 divided by the rank of the first relevant result, averaged over questions. It suits FAQ-style questions with one right answer, where the first good hit is what matters.

**NDCG@k** (normalised discounted cumulative gain) uses **graded** relevance. Each result contributes a gain of 2^grade − 1, discounted by log2(position + 1). Dividing by the DCG of the ideal ordering of every labelled document gives a score from 0 to 1. NDCG separates "the exact answer first" from "a partly relevant page first", which binary precision can't. Its weakness is that the grades are judgements, and the scale must be defined and used consistently (step 7.2, Building a labelled evaluation set).

**Choosing k and reading means.** Start at k = 5, the number of chunks a typical answer prompt carries, then compare k = 10 and k = 20 to see whether a reranker or a bigger prompt would help. A mean hides the distribution: report per-question results too, because one question at 0 can matter more than an average of 0.8. The confidence interval in step 7.3 (Groundedness, relevance and citation fidelity) says how much a mean over a few dozen questions can be trusted.

**Azure and Foundry.** Microsoft Foundry's **Document Retrieval** evaluator computes NDCG, XDCG, Fidelity, Max Relevance and Holes (unlabelled documents) from your labels without a model. Its **Retrieval** evaluator instead uses an LLM judge to score context relevance on a 1–5 scale. Implementing the metrics yourself first means you can check what any tool reports.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Evaluation in Microsoft Foundry](https://learn.microsoft.com/en-us/azure/foundry/concepts/evaluation-overview) · doc · about 15 min · before this step. Shows where retrieval metrics sit among Foundry's evaluation workflows.
<!-- learn:end -->

## Check questions

```question
prompt: Precision@5 vs Recall@5 — which needs labelled ground truth for all relevant documents, and why?
answer: Recall@5. Its denominator is the number of all relevant documents for the question, so every relevant document must be labelled; precision only needs a judgement for the five results returned.
explanation: >-
  An unlabelled relevant document shrinks the denominator and inflates recall without anyone noticing. Foundry's
  Document Retrieval evaluator reports these gaps as "holes".
source: handoff
```

```question
prompt: The top five for a question are a, b, c, d, e. The relevant documents are a, c and x. What are Precision@5 and Recall@5?
options:
  - Precision@5 = 2/5 and Recall@5 = 2/3
  - Precision@5 = 2/3 and Recall@5 = 2/5
  - Precision@5 = 2/5 and Recall@5 = 1
  - Precision@5 = 1 and Recall@5 = 2/3
answer: Precision@5 = 2/5 and Recall@5 = 2/3
explanation: >-
  Two of the five results are relevant (precision), and two of the three relevant documents were found (recall); x
  was never retrieved.
source: handoff
```

```question
prompt: Two systems have the same Precision@5. Why might NDCG@5 still rank one clearly higher?
answer: NDCG uses graded relevance and position. A system that puts the exact answer (grade 3) first scores higher than one that puts a partly relevant page (grade 1) first, even if both return the same number of relevant documents.
explanation: >-
  Binary metrics treat every relevant document alike. For an FAQ, the difference between "the answer" and "related"
  is exactly what users notice.
```

```question
prompt: When is MRR the right headline metric, and when is it misleading?
answer: It suits questions with one right answer, where the first relevant hit is what matters (a typical FAQ). It misleads when an answer needs several documents, because it ignores everything after the first hit.
explanation: >-
  Pair MRR with Recall@k when answers combine evidence from more than one source.
```

```question
prompt: Mean Recall@5 is 0.85 across 40 questions. Why still read the per-question results?
answer: A mean hides failures. Six questions at 0 recall mean six topics where the answer cannot be grounded at all, which matters more than the average, and the fix is usually specific (an analyzer, a missing chunk, a filter).
explanation: >-
  Report the distribution and the worst questions next to the mean, and a confidence interval (step 7.3, Groundedness, relevance and citation fidelity) for how much
  the mean itself can be trusted.
```

## Hands-on

Implement in `index.ts`:

- `topK`, `precisionAtK` and `recallAtK`: distinct ids, divide by k, and recall refuses to run without labels.
- `reciprocalRank`: 1 / the first relevant rank within k.
- `dcg` and `ndcgAtK`: exponential gain, log2 discount, and the ideal order of every labelled document.
- `evaluateRun(questions, run, k)`: per-question metrics and their means. A missing result is an error, not a zero.

The tests check every metric against the hand-worked example in the diagram, which you can also do on paper.

## Recap and next

You can compute and explain Precision@k, Recall@k, MRR and NDCG, say which needs complete labels, and choose k for a RAG prompt. **Next:** step 7.2 (Building a labelled evaluation set) builds the labelled set that these metrics depend on, and keeps it honest.
