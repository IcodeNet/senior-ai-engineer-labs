# Evaluation as a CI quality gate

> **Cost notice.** This step is offline: it compares stored per-question scores and costs nothing. A gate that runs a live evaluation in CI pays for every query and judge call it makes. Count that cost per pull request before you turn it on. The workflow you build here keeps the Foundry evaluation GitHub Action (preview) off until a repository variable turns it on, because each run calls your agents and the judge model.

## Concept

An evaluation that someone runs by hand, now and then, doesn't stop regressions. A **quality gate** runs the same evaluation on every change to prompts, chunking, analyzers, retrieval settings or models. It compares the candidate with the baseline from `main`, question by question, and gives one verdict:

```text
baseline run (main) ──┐
candidate run (PR) ───┤  same questions, same order
                      │  (held-out set)
                      ▼
paired bootstrap of candidate − baseline
→ mean diff + 95% CI
                      │
                      ▼
per metric:
  below min?                  → fail
  significant drop, critical  → fail
  significant drop > maxDrop  → fail
  drop within noise/tolerance → warn
  otherwise                   → pass
```

In CI the gate is one job of a workflow. Beside it, Foundry's evaluation GitHub Action (**preview**) can evaluate the agents themselves on the same pinned dataset:

```text
pull_request
├─► course-gate (every PR, offline)
│   ├─ verify dataset sha256
│   └─ eval:gate on stored scores
│      └─ verdict fail → exit 1 → PR blocked
│
└─► foundry-eval (preview, opt-in, same-repo PRs only)
    ├─ verify dataset sha256
    ├─ azure/login (OpenID Connect, no secret)
    └─ ai-agent-evals: agent-ids baseline,candidate
       baseline-agent-id, data-path = that dataset
```

Why a senior engineer cares: a tweak that raises answer fluency but quietly drops Recall@5 is a release that answers from the wrong evidence. The gate must catch that, and it must not block every pull request on noise, or people learn to ignore it.

## Theory

**Thresholds and comparisons.** Use two kinds of rule. An absolute **minimum** ("Recall@5 at least 0.6") encodes the product bar. It fails even when the baseline was already bad, so a slow decline can't hide behind small steps. A **comparison** with the baseline catches regressions above the bar. Each metric gets a tolerance (`maxDrop`) for drops the team accepts in exchange for something else, such as latency or cost. Mark the metrics that must never regress as **critical**. Recall@k is the usual one in RAG, because evidence that never reaches the prompt can't be recovered later.

**Significance with a paired bootstrap.** Both runs score the same questions, so compare them *per question*. Resample questions with replacement and average the candidate − baseline differences. The spread of those averages is the interval. Pairing cancels question difficulty: a hard question is hard in both runs, so only the change remains. A drop is **significant** when the whole interval is below zero. A drop whose interval includes zero is consistent with noise, so warn and show the regressed questions instead of blocking. Seed the resampling, so the same scores always give the same verdict.

**Making it work in practice.** Gate on the **held-out set** (step 7.2, Building a labelled evaluation set) and tune on the development set. Pin everything that isn't under test: corpus snapshot, index definition, judge model and version, and temperature 0 for any model call. Otherwise the gate measures drift. Store per-question scores as a CI artifact next to the verdict, and print the largest regressions, because a reviewer needs "e03 lost its answer" more than "recall −0.08". Re-baseline only by merging to `main`, never by editing thresholds in the pull request that fails them. Watch the cost too: a live gate on 50 questions with three judge metrics is 150 judge calls per run.

**Foundry's evaluation GitHub Action (preview).** `microsoft/ai-agent-evals` invokes Foundry agents with the queries in a data file, runs the evaluators it lists, and writes a summary with confidence intervals. With several `agent-ids` (`name:version`, comma-separated) it adds a pairwise statistical comparison against `baseline-agent-id`, or against the first agent when that's not set. Its inputs are `azure-ai-project-endpoint`, `deployment-name` (the judge model), `data-path` and `agent-ids`. The data file is JSON with a `name`, an `evaluators` list from the project's evaluator catalog (such as `builtin.groundedness`) and `data` rows with a `query` and optional `ground_truth` or `context`. It's in preview: no SLA, and not recommended for production workloads, so it reports beside the course gate rather than in place of it.

**A workflow you can trust.** The reviewable parts of the workflow are the ones that decide the verdict:

- **Pinned dataset.** Commit the data file and check its sha256 in the workflow (`sha256sum -c`), so a pull request can't change the questions and the verdict in the same commit. Re-pin it in a reviewed commit.
- **Pinned actions.** Pin every action to a reviewed full commit SHA, not a tag such as `@v3-beta`, which can move.
- **A fixed baseline.** Set `baseline-agent-id` to the version on `main`, and list it with the candidate in `agent-ids`.
- **Failing on regression.** The course gate job has no condition and no `continue-on-error`, and exits 1 when the verdict is fail; branch protection makes that block the merge. A warning exits 0 and leaves its report.
- **Credentials.** Sign in with OpenID Connect (`azure/login`), with `id-token: write` granted on the Foundry job only, so the course gate can't request a token; the workflow itself grants only `contents: read`. Keep the endpoint and IDs in a protected environment's secrets, skip fork pull requests, and never use `pull_request_target`, which runs fork code with secrets.

**Foundry projects in CI/CD: evaluate, then promote what was evaluated.** Foundry runs agent evaluations inside a pipeline in two ways. The GitHub Action and the Azure DevOps extension (the `AIAgentEvaluation@2` task, both in preview) invoke the agents with a dataset's queries, run evaluators from the Foundry catalog, and report confidence intervals and significance, so you can find problems before an update reaches production ([GitHub Action](https://learn.microsoft.com/en-us/azure/foundry/how-to/evaluation-github-action), [Azure DevOps](https://learn.microsoft.com/en-us/azure/foundry/how-to/evaluation-azure-devops)). For hosted agents, `azd ai eval run start --fail-on pass-rate=0.8` turns a registered evaluation into a build gate, and a pipeline can map branches to environments, such as `main` to production ([Set up CI/CD for hosted agents](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/set-up-ci-cd-cli)). Evaluation only protects production if the pipeline then deploys the thing it evaluated, so this step's workflow ends with a `promote` job. The promote job must match a template, `PROMOTE_JOB`, exactly: the same keys at job and step level, the same values and the same three steps (checkout with no options, `azure/login`, and the deploy command `PROMOTE_COMMAND`). Only whitespace and an outer `${{ }}` in other exact values (a value checked against a pattern, such as `deployment-name`, keeps its `${{ }}`, so `${{ github.head_ref }}` or `${{ vars.X }}` is refused), the case of action inputs and of the environment name, an environment `url`, a positive `timeout-minutes` and the action's version pin can differ. The deploy command must match byte for byte, with at most one trailing newline, because a newline in the wrong place runs the script without its arguments. Every job matches a template of its own (`COURSE_GATE_JOB`, `FOUNDRY_EVAL_JOB` and `PROMOTE_JOB`), compared in the same way, and only the promote job touches production: the workflow may contain only those three jobs, and no `workflow_call` trigger. Workflow-level `defaults` and `env` are checked too, because GitHub applies them to every job: any `defaults` is refused, and so is workflow-level `env` that reads secrets. `promotionProblems` reports every difference with its path and the expected value, so an added `container`, `shell`, second checkout or extra command is refused rather than overlooked. The template encodes these rules:

- **After the gate.** The job `needs: course-gate`, so it waits for the gate and is skipped when the gate fails. An `if` with `always()`, `failure()` or `cancelled()` would undo that.
- **Only from `main`.** Its `if` is exactly `github.event_name == 'push' && github.ref == 'refs/heads/main'`, and the push trigger lists only `main`. It never runs for a pull request, so only a reviewed, merged change reaches production.
- **A protected environment.** It deploys through the `production` environment. Give that environment a protection rule with required reviewers, and limit it to `main` ([Deploy to Azure infrastructure with GitHub Actions](https://learn.microsoft.com/en-us/devops/deliver/iac-github-actions#prerequisites)). Those rules are repository settings that a workflow file doesn't contain, so the validator can't see them. If the environment requires approval, a job can't read its environment secrets until a required reviewer approves it.
- **OpenID Connect, no secret.** It grants `id-token: write` on this job only, and signs in with `azure/login` with exactly `client-id`, `tenant-id` and `subscription-id`. It has no `creds`, no client secret, no other `secrets.` reference and no `az login` in a script ([Use the Azure Login action with OpenID Connect](https://learn.microsoft.com/en-us/azure/developer/github/connect-from-azure-openid-connect)).
- **The evaluated version, unchanged.** The gate job records the agent version it evaluated (`name:version`) and the dataset's sha256 as job outputs. The promote step deploys `needs.course-gate.outputs.agent`. It doesn't rebuild, re-evaluate or name a version of its own, because a rebuilt artifact is not the one that passed. Hosted agents are the exception: their source is packaged and deployed separately for each environment, instead of sharing one build artifact. There, you promote the tested source revision by checking out the same commit for each environment ([Promote hosted agents to production](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/deploy-hosted-agent-production#promote-releases-across-environments)).

In this step, `./scripts/promote.sh` stands in for the deployment command. No workflow runs against Azure here, and no Foundry project is created: the workflow is built, checked and printed as YAML.

Foundry also offers an `azd` evaluation extension that fails a pull request when a registered evaluation's pass rate is below a threshold. Knowing how the comparison works lets you read those reports critically, and gate on your own metrics where the built-in evaluators don't fit.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [ai-agent-evals: the Foundry evaluation GitHub Action and sample datasets](https://github.com/microsoft/ai-agent-evals) · sample · about 30 min · alongside this step. The action and datasets behind Microsoft's CI evaluation, to compare with this step's gate.
<!-- learn:end -->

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
prompt: "A teammate adds Foundry's evaluation Action as `microsoft/ai-agent-evals@v3-beta`, with data-path pointing at a file any pull request can edit, agent-ids set to the candidate only, and continue-on-error on the course gate job. What do you change?"
answer: >-
  Pin the action to a full commit SHA, verify the dataset's sha256 in the workflow, list the baseline from main in
  agent-ids and set baseline-agent-id, and remove continue-on-error so a failing gate blocks the merge.
explanation: >-
  Each change closes a way for the verdict to drift: a moving tag, questions edited in the same pull request, a
  comparison with no fixed baseline, and a failure that doesn't fail the job.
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

For the workflow:

- `foundryDataset(name, evaluators, rows)` and `datasetFile(dataset)`: the Action's data file, its committed bytes and their sha256.
- `qualityGateWorkflow(options)`: the course gate job and the opt-in Foundry job, with every action pinned. `toYaml` (provided) writes it as YAML.
- `workflowProblems(workflow, dataset)`: unpinned actions, an unverified or re-pointed dataset, a missing baseline, a gate that can't fail, and unsafe triggers or credentials. It also includes `promotionProblems(workflow)`.
- `promotionProblems(workflow)`: the promote job. It needs the gate, runs only on a push to `main`, deploys through `production`, signs in with OpenID Connect and no secret, and deploys the evaluated version from the gate's outputs without rebuilding it.
- `gateExitCode(result)`: 1 on fail, 0 otherwise.

The tests feed 20-question runs through the gate. They check that a recall drop across several questions fails, that a one-question wobble warns, that a consistent small drop within tolerance warns while a large one fails, that the minimum applies even with no change, and that an improvement is reported as significant. `workflow.test.ts` checks the YAML: the pinned dataset and its evaluators, the baseline, pinned actions, and a gate that exits 1 on a regression. `promote.test.ts` tries adversarial promote jobs: no `needs`, `if: always()`, a pull request trigger, a secrets-based login, a rebuild, and a hard-coded version.

## Recap and next

You can turn evaluation into a CI gate: thresholds and tolerances per metric, recall as a critical metric, significance from a paired bootstrap, warnings for noise, and per-question detail for reviewers. You can also wire it into a workflow beside Foundry's evaluation GitHub Action (preview), with a pinned dataset, pinned actions and a fixed baseline, and promote exactly the evaluated version from `main` through a protected environment with OpenID Connect. With Module 7, retrieval and answers are measured with labelled, leakage-free sets, groundedness and relevance are separated, and changes are gated. **Next:** step 7.5 (Recap: what we learned) goes back over the module, step by step, with what changes in production. Then Module 8 builds the grounded answer API that these evaluations measure.
