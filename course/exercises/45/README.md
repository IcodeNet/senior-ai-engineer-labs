# 45 · Evaluation as a CI quality gate

*Module 7 · Evaluation · step 4 of 4 · Track: TypeScript*

> **Cost notice.** This step is offline: it compares stored per-question scores and costs nothing. A gate that runs a live evaluation in CI pays for every query and judge call it makes. Count that cost per pull request before you turn it on.

## Concept

An evaluation that someone runs by hand, now and then, doesn't stop regressions. A **quality gate** runs the same evaluation on every change to prompts, chunking, analyzers, retrieval settings or models. It compares the candidate with the baseline from `main`, question by question, and gives one verdict:

```text
 baseline run (main)  ─┐   same questions,      paired bootstrap of        per metric:
                       ├─► same order      ───► candidate − baseline ───►  below min?                → fail
 candidate run (PR)  ──┘   (held-out set)       → mean diff + 95% CI       significant drop, critical → fail
                                                                           significant drop > maxDrop → fail
                                                                           drop within noise/tolerance → warn
                                                                           otherwise                   → pass
```

Why a senior engineer cares: a tweak that raises answer fluency but quietly drops Recall@5 is a release that answers from the wrong evidence. The gate must catch that, and it must not block every pull request on noise, or people learn to ignore it.

## Theory

**Thresholds and comparisons.** Use two kinds of rule. An absolute **minimum** ("Recall@5 at least 0.6") encodes the product bar. It fails even when the baseline was already bad, so a slow decline can't hide behind small steps. A **comparison** with the baseline catches regressions above the bar. Each metric gets a tolerance (`maxDrop`) for drops the team accepts in exchange for something else, such as latency or cost. Mark the metrics that must never regress as **critical**. Recall@k is the usual one in RAG, because evidence that never reaches the prompt can't be recovered later.

**Significance with a paired bootstrap.** Both runs score the same questions, so compare them *per question*. Resample questions with replacement and average the candidate − baseline differences. The spread of those averages is the interval. Pairing cancels question difficulty: a hard question is hard in both runs, so only the change remains. A drop is **significant** when the whole interval is below zero. A drop whose interval includes zero is consistent with noise, so warn and show the regressed questions instead of blocking. Seed the resampling, so the same scores always give the same verdict.

**Making it work in practice.** Gate on the **held-out set** (step 43) and tune on the development set. Pin everything that isn't under test: corpus snapshot, index definition, judge model and version, and temperature 0 for any model call. Otherwise the gate measures drift. Store per-question scores as a CI artifact next to the verdict, and print the largest regressions, because a reviewer needs "e03 lost its answer" more than "recall −0.08". Re-baseline only by merging to `main`, never by editing thresholds in the pull request that fails them. Watch the cost too: a live gate on 50 questions with three judge metrics is 150 judge calls per run.

**Foundry.** Microsoft Foundry's evaluation GitHub Action (**preview**) runs agent evaluations in a workflow, compares several agent versions against a baseline, and reports confidence intervals and significance tests. Foundry also describes automated quality gates in CI/CD as part of observability. Knowing how the comparison works lets you read those reports critically, and gate on your own metrics where the built-in evaluators don't fit.

## Check questions

```question
prompt: A pull request improves answer fluency but lowers Recall@5 from 0.86 to 0.78 on the held-out set, with the paired 95% interval entirely below zero. What should the gate do?
answer: Fail. Recall is critical in RAG, the drop is significant, and lost evidence cannot be recovered by a better-sounding answer.
explanation: >-
  Fluency gains on top of worse evidence produce confident, less grounded answers. Make recall a critical metric so
  that no tolerance applies to it.
source: handoff
```

```question
prompt: Why compare runs with a paired bootstrap instead of two separate confidence intervals?
answer: Both runs answer the same questions. Pairing takes per-question differences, which cancels question difficulty and gives a much tighter interval for the change than two overlapping intervals would.
explanation: >-
  Two unpaired intervals often overlap even when every question got better; the paired interval shows it.
```

```question
prompt: One of 20 questions drops from 1 to 0.5 recall and everything else is unchanged. Should the gate block the merge?
options:
  - No. Warn and show the regressed question; the interval includes zero, so the drop is consistent with noise
  - Yes. Any drop must block
  - No, and do not report it
  - Yes, and lower the threshold so it passes next time
answer: No. Warn and show the regressed question; the interval includes zero, so the drop is consistent with noise
explanation: >-
  A gate that fails on noise trains people to ignore it. A warning with the per-question detail lets a reviewer
  decide, while a real, consistent drop still fails.
```

```question
prompt: Why does the gate need an absolute minimum as well as a comparison with the baseline?
answer: Comparisons only catch drops relative to the last run. A series of small, tolerated drops, or a baseline that is already poor, would pass every comparison; the minimum holds the product bar regardless.
explanation: >-
  Thresholds encode what the product needs; comparisons encode "do not make it worse". Use both.
```

```question
prompt: A teammate suggests running the gate on the development set because it is larger. What is the problem?
answer: The development set is what prompts and settings were tuned on, so its scores are optimistic and changes that overfit it pass. Gate on the held-out set, and keep the development set for iteration.
explanation: >-
  The held-out set exists to estimate performance on unseen questions. A gate is exactly that kind of decision.
source: handoff
```

## Hands-on

`mulberry32` is provided. Implement in `index.ts`:

- `pairedBootstrapDiff(baseline, candidate, options)`: the seeded, paired interval for the mean difference.
- `gate(baseline, candidate, policy)`: minimums, critical metrics, tolerated drops, noise warnings and one overall verdict. Runs on different questions are refused.
- `regressions(baseline, candidate, metric)`: the per-question detail a reviewer reads, largest drop first.

The tests feed 20-question runs through the gate. They check that a recall drop across several questions fails, that a one-question wobble warns, that a consistent small drop within tolerance warns while a large one fails, that the minimum applies even with no change, and that an improvement is reported as significant.

## Recap and next

You can turn evaluation into a CI gate: thresholds and tolerances per metric, recall as a critical metric, significance from a paired bootstrap, warnings for noise, and per-question detail for reviewers. With Module 7, retrieval and answers are measured with labelled, leakage-free sets, groundedness and relevance are separated, and changes are gated. **Next:** Module 8 (planned) builds the grounded answer API that these evaluations measure.

## Further reading

- [Run an evaluation in a GitHub Action (preview): baselines, confidence intervals, significance](https://learn.microsoft.com/en-us/azure/foundry/how-to/evaluation-github-action)
- [Observability in generative AI: automated quality gates in CI/CD](https://learn.microsoft.com/en-us/azure/foundry/concepts/observability)
- [Foundry RAG evaluators: scores, thresholds and the Document Retrieval metrics](https://learn.microsoft.com/en-us/azure/foundry/concepts/evaluation-evaluators/rag-evaluators)
