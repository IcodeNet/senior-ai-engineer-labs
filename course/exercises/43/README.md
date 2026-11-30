# Building a labelled evaluation set

> **Cost notice.** This step is offline: it makes no Azure or model calls and costs nothing.

## Concept

Every metric in step 7.1 (Retrieval metrics: Precision@k, Recall@k, MRR and NDCG) is only as good as its labels. A labelled set is a product with its own quality bar: real questions, judged consistently, pointing only at content that may be served, and split so that tuning never sees the questions used to decide a release:

```text
support logs ─┐
authors ──────┼─► questions + labels + intent group
synthetic ────┘     │
                    ├─ validate: ids, duplicates,
                    │  grades 0–3, governed targets,
                    │  answerability
                    │
                    └─ split by group (seeded hash)
                         ├─► dev set
                         │   (tune prompts, k, analyzers)
                         └─► held-out set
                             (decide releases; rarely read)

leakage check: no shared id, group or near-duplicate
across the two
```

Why a senior engineer cares: a team that tunes on its test questions reports numbers that production never sees. A set that labels a draft answer as "relevant" rewards the system for leaking it.

## Theory

**Where questions come from.** The best source is real user questions from support logs (with personal data removed, as step A2.2 (PII detection and redaction) shows). Add author-written questions for content that users don't ask about yet, and synthetic paraphrases to probe wording, but record each item's origin, so you can report on real questions separately. Include **unanswerable** questions, such as an account type that Northbank doesn't offer or a rate that isn't in force yet. The right behaviour for those is to abstain (Module 8 builds it), and a set without them can't measure it.

**Judging relevance.** Use a written scale. Here, 3 is the answer, 2 is relevant, 1 is partly relevant, and 0 is judged not relevant, which is different from unlabelled. Judge against the content that may be served: a label on a draft, retired or future answer is a governance bug in the dataset. Have two people judge a sample independently and measure agreement with **Cohen's kappa**, which corrects raw agreement for chance. A low kappa means the scale or the instructions need work before the numbers mean anything. Recall needs *every* relevant document labelled, so for each question, check the other candidates too: pool the top results of several systems (BM25, vector, hybrid) and judge them all.

**Development and held-out sets.** Tune on the development set and decide on the held-out set, which you read rarely, because every look at it is a little tuning. Split **by intent group**, not by item. Paraphrases of one need ("report a stolen card", "who do I ring if someone took my card") must land on the same side, or the held-out score measures memory of the wording. A seeded, stable hash makes the split reproducible on every machine and keeps an item's side fixed as the set grows. Check for leakage explicitly: shared ids, shared groups and near-duplicate wording.

**Keeping it honest over time.** Version the set with the corpus. When an answer is retired, its labels must change, and the validator catches it. Track coverage, so that every governed answer has at least one question. Size matters too: with 18 questions, one question is 5.6% of the mean, which is why step 7.3 (Groundedness, relevance and citation fidelity) puts a confidence interval on every score.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [RAG preparation phase (Azure Architecture Center)](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/rag/rag-preparation-phase) · guide · about 20 min · alongside this step. Covers gathering representative documents and test queries, including the queries your content doesn't answer.
<!-- learn:end -->

## Check questions

```question
prompt: Why split an evaluation set by intent group rather than by individual question?
answer: Paraphrases of the same need are near-copies. If one is in the development set and another is held out, tuning on the first inflates the held-out score; grouping keeps every paraphrase on one side.
explanation: >-
  The held-out set exists to estimate performance on questions the system was not tuned on. Group leakage quietly
  defeats it.
source: handoff
```

```question
prompt: A labeller marks the 2027 overdraft draft as the best answer to "What will the overdraft rate be?". What is wrong?
answer: The draft is not approved or in force, so it may never be served. Labelling it relevant rewards a system that retrieves it; the right label is unanswerable (abstain), or the current approved answer if the question is about today's rate.
explanation: >-
  Labels must follow the same governance rules as retrieval. The validator refuses labels on anything that is not
  approved and in date.
```

```question
prompt: Two judges agree on 90% of relevance labels, but 85% of items are "not relevant". Is 90% good agreement?
answer: Not necessarily. With such a skewed split, chance agreement is already about 75%, so Cohen's kappa is only about 0.6. Kappa corrects for chance and is the number to report.
explanation: >-
  Raw agreement flatters skewed labels. Fix low kappa with a clearer written scale and examples before trusting the
  set.
```

```question
prompt: Why include questions the knowledge base cannot answer?
options:
  - To measure whether the system abstains instead of inventing an answer
  - To make the metrics lower so improvements look larger
  - They are noise and should be removed
  - To test the search service's latency
answer: To measure whether the system abstains instead of inventing an answer
explanation: >-
  A RAG system's most expensive failure is a confident answer without evidence. Only unanswerable items can catch it.
```

```question
prompt: Your team looks at held-out results after every prompt change. What is the risk, and what is the fix?
answer: Each look is a small amount of tuning, so the held-out set gradually becomes a second development set and stops predicting production. Tune on the development set, run held-out only for release decisions, and refresh it from new real questions.
explanation: >-
  The CI gate in step 7.4 (Evaluation as a CI quality gate) can use the held-out set automatically, so people need not read it question by question.
```

## Hands-on

`dataset.ts` holds an 18-item Northbank set with grades, intent groups, origins and two unanswerable questions. Implement in `index.ts`:

- `normaliseQuestion` and `validateSet(items, asOf)`: duplicates, empty questions, missing groups, grades from 0 to 3, labels only on governed answers, and answerability consistent with the labels.
- `uncovered(items, asOf)`: governed answers that no question tests.
- `fnv1a` and `splitSet(items, { heldOutShare, seed })`: a reproducible split by group.
- `jaccard` and `leakage(dev, heldOut)`: shared ids, shared groups and near-duplicates.
- `cohenKappa(a, b)`: agreement between two judges beyond chance.

## Recap and next

You can build an evaluation set from real and authored questions, judge it on a written scale, measure judge agreement, respect governance in the labels, and split it without leakage. **Next:** step 7.3 (Groundedness, relevance and citation fidelity) moves from retrieval to answers: are they grounded in the evidence, are they relevant to the question, and how sure can you be?
