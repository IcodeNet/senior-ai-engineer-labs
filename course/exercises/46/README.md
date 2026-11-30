# Recap: what we learned

Module 7 replaces "the answers look fine" with numbers that Northbank can defend: retrieval metrics on a labelled, leakage-free set, separate scores for groundedness, relevance and safety, and a CI gate that blocks a real regression without blocking every pull request on noise. This recap goes back over each step: the problem it solves, what the course does about it, and what changes when Northbank's evaluation runs on every release.

There is no hands-on in this step. `notes.md` is yours to fill in: for each step, write the one decision you would explain in a design review.

## What each step solved

### 7.1 · Retrieval metrics: Precision@k, Recall@k, MRR and NDCG

- **The problem.** Step 5.4 picked a retrieval mode with one number, MRR@5, which says how soon the first relevant result appears and nothing about the rest of what the prompt receives.
- **Our approach.** Precision@k, Recall@k, MRR and NDCG with graded labels (0–3), computed by hand on the overdraft example and then in code, with the rule that Recall@k needs every relevant document labelled and that k is the number of passages the prompt actually gets.
- **In production?** Yes, these are the standard metrics, and Foundry's Document Retrieval evaluator reports NDCG and XDCG with a holes count for unlabelled results. Watch the holes count: a high one means the scores are about the labels, not the search. Report Recall at the prompt's k, because evidence ranked below the cut-off never reaches the model.

### 7.2 · Building a labelled evaluation set

- **The problem.** Metrics on a handful of invented questions, judged inconsistently and tuned against the same questions that decide a release, report numbers that production never sees.
- **Our approach.** A set built from support logs, author questions and labelled synthetic questions, graded on a written 0–3 scale, checked for judge agreement, with labels that point only at approved, in-date content, and split into dev and held-out sets by intent group with a seeded hash and a leakage check.
- **In production?** Yes. Treat the set as a versioned product: an owner, a changelog, new questions from real misses each month, and re-labelling when content changes, because a retired policy left as "relevant" rewards the system for serving it. Keep the held-out set out of everyday tuning, and refresh it when people have seen it too often to call it unseen.

### 7.3 · Groundedness, relevance and citation fidelity

- **The problem.** An answer can be on topic and wrong (the ungrounded overdraft fee), grounded and off topic (an ISA fact for an overdraft question), or grounded and relevant but harmful, and one blended score hides which.
- **Our approach.** Groundedness and relevance scored separately, citation fidelity checked deterministically against the cited passages, an LLM judge with position and verbosity bias controls, a bootstrap confidence interval on each score, and Foundry's risk and safety evaluators read with missing results failing closed and threshold scores sent to human review.
- **In production?** Yes, with the deterministic checks first because they are cheap and exact, and the judge for what they can't see. Pin the judge model and its prompt, and recalibrate against human labels when either changes, since a new judge moves every score. Keep the safety evaluators at the default threshold of 3 or stricter, and treat an evaluator that didn't run as a failure.

### 7.4 · Evaluation as a CI quality gate

- **The problem.** An evaluation that someone runs by hand now and then doesn't stop the change that raises fluency but drops Recall@5.
- **Our approach.** A gate that runs the held-out set on the baseline from main and on the candidate, compares them question by question with a paired bootstrap, fails below a minimum or on a significant drop in a critical metric such as recall, warns on drops within noise, and shows per-question detail to reviewers. In a GitHub workflow the gate job exits 1 on a fail, and the Foundry evaluation GitHub Action (preview) runs beside it, opt-in, on the same sha256-pinned dataset with its evaluators, pinned actions and a fixed `baseline-agent-id`.
- **In production?** Yes, this is how the gate should work, and the Foundry evaluation GitHub Action (preview) reports baselines, confidence intervals and significance in the same way. Because it's in preview, keep it reporting beside your own gate rather than as the only one, and keep it off for fork pull requests. Budget the judge calls per pull request, cache the baseline run per main commit, and run the full set nightly if it is too slow for every change. Review warnings rather than silencing them, and change a threshold only in a reviewed commit.

## Check questions

```question
prompt: "A pull request changes the chunk size. The gate shows Recall@5 down 0.04 with a 95% interval of −0.09 to +0.01, and groundedness up. What does the gate do, and what do you do?"
answer: "It warns rather than fails, because the interval includes zero, so the drop isn't significant on this set. Read the per-question detail for the lost questions, and if the drop is real, add questions to the held-out set until the gate can tell. Better groundedness doesn't offset lost recall."
explanation: >-
  Recall is critical because evidence that isn't retrieved can't be cited. A warning means look closer, not merge without reading.
```

```question
prompt: "Groundedness is 4.6 on the dev set and 3.9 on the held-out set after a month of prompt tuning. Which number goes in the release note, and why is there a gap?"
answer: "The held-out number. The gap means the prompts have been fitted to the dev questions, which is what the split by intent group exists to expose."
explanation: >-
  The dev set is for tuning, so its score drifts up with tuning. Only the held-out set measures how the system does on questions it wasn't tuned against.
```

```question
prompt: "Northbank retires the 2025 overdraft policy, but the evaluation set still labels its chunks as the answer to three questions. What happens to the metrics, and what is the fix?"
answer: "The governed system correctly stops returning the retired chunks, so Recall and NDCG drop for those questions and the gate may fail a correct system. Update the labels whenever content is retired or replaced, and keep the validator check that labels point only at approved, in-date content."
explanation: >-
  Labels are part of the governed content. A label that points at retired content rewards the system for leaking it and punishes it for following the rules.
```

## Further reading

- [Foundry RAG evaluators: Document Retrieval (NDCG, XDCG, Fidelity, holes), Groundedness, Relevance and Response Completeness](https://learn.microsoft.com/en-us/azure/foundry/concepts/evaluation-evaluators/rag-evaluators)
- [Hybrid search ranking with RRF (the modes compared in step 5.4)](https://learn.microsoft.com/en-us/azure/search/hybrid-search-ranking)
- [Run an evaluation in a GitHub Action (preview): baselines, confidence intervals, significance](https://learn.microsoft.com/en-us/azure/foundry/how-to/evaluation-github-action)
- [Observability in generative AI: deterministic and judge evaluators, quality gates in CI/CD](https://learn.microsoft.com/en-us/azure/foundry/concepts/observability)
- [Risk and safety evaluators: severity scale, threshold, output fields](https://learn.microsoft.com/en-us/azure/foundry/concepts/evaluation-evaluators/risk-safety-evaluators)
- [Risk and safety evaluations: Transparency Note (defect rate, human review)](https://learn.microsoft.com/en-us/azure/foundry/concepts/safety-evaluations-transparency-note)

**Microsoft Learn: training, credentials and guides**
- [Large language model end-to-end evaluation](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/rag/rag-llm-evaluation-phase) (Azure Architecture Center: metrics, aggregation and reporting)
- [Set up continuous and scheduled evaluation](https://learn.microsoft.com/en-us/azure/foundry/observability/how-to/continuous-scheduled-evaluation) (Foundry: evaluating production traffic after release)

**Next:** Module 8 builds the grounded answer API that this gate measures.
