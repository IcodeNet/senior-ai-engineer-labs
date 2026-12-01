# Model and vendor selection

> **Cost notice.** This step is offline: it uses deterministic fakes, makes no Azure or model calls and costs nothing.

## Concept

"Which model (or vendor, or self-hosted stack) should we use?" gets decided in meetings by whoever argues loudest — unless someone brings a **weighted scorecard** and shows how robust the answer is.

Why a senior engineer cares: step 10.1 (RAG or agent) picks the simplest design that meets the need. A model choice needs the same discipline: non-negotiables first, then weighted criteria measured on your own labelled set (Module 7), with cost and latency from steps A3.3 and A3.2.

## Theory

1. **Hard constraints first.** Data residency, contractual terms or a security certification are not trade-offs: an option that fails one is **eliminated**, however good its scores. Weighting them would let a great score buy its way past a compliance requirement.
2. **Normalise** each criterion across the remaining options with min-max scaling so units (pence, milliseconds, accuracy) are comparable; invert "lower is better" criteria; a criterion where everyone ties gives everyone 1. Min-max scaling has two known weaknesses: it **stretches small gaps** (quality 0.80 vs 0.90 becomes 0 vs 1), and it causes **rank reversal** — adding or removing an option, including by elimination, changes every score and can reorder the others. When the scorecard must be auditable over time, prefer **fixed reference scales** agreed in advance (for example quality 0.5 → 0, 1.0 → 1; cost £0 → 1, £20 → 0).
3. **Weight** and sum. Weights encode priorities, so agree them *before* seeing the scores and normalise them to sum to 1.
4. **Sensitivity.** Nudge each weight up and down by a fraction and see whether the winner changes. A decision that flips when "quality" matters 30% more is a decision to discuss openly, not to present as obvious.

Values in the tests are illustrative, not benchmarks or prices. Real inputs come from your own evaluation (Module 7) and verified pricing.

**The Northbank scorecard: one decision per role.** The Northbank flow uses three kinds of model, and each role has its own bar. A chat model writes the grounded answers (step 8.4, The grounded answer API). A small model can rewrite queries before search, where latency matters most. An embedding model produces the vectors for the index and the query vectorizer. Score each role separately, with thresholds agreed in advance:

| Role | Quality (your labelled set) | P95 latency | Cost per 1,000 requests |
| --- | --- | --- | --- |
| Answer | groundedness pass rate ≥ 0.85 | ≤ 4,000 ms | ≤ 200p |
| Query rewrite | rewrites that keep Recall@5 ≥ 0.90 | ≤ 800 ms | ≤ 20p |
| Embedding | Recall@5 ≥ 0.80 | ≤ 300 ms | ≤ 5p |

A candidate that misses any bar is rejected with every reason listed. The survivors go through the weighted scorecard above. A small model often wins the rewrite and loses the answer, which is why there is one decision per role, not one per vendor.

**Embeddings have an extra hard constraint: the index.** A vector field's `dimensions` is fixed when the field is created, and the embedding output must match it. The Northbank field holds `text-embedding-3-small` vectors at 1,536 dimensions. `text-embedding-3-large` produces 3,072 by default, so it doesn't fit as configured. The third-generation models accept a `dimensions` parameter (1–1,536 for small, 1–3,072 for large), so large could be asked for 1,536. Matching dimensions doesn't make two models compatible, though. Vectors from different models live in different embedding spaces, so switching models means re-embedding every document into a new index or a new field, with a rollback path (Learn's embedding migration guide covers the options). The scorecard flags that reindex as a cost of the choice.

**LLMs, small models and code models in Foundry.**

- **Deployment option.** Serverless API is the preferred deployment option in Foundry, and it covers all Azure OpenAI models and selected partner models ([Deployment overview for Microsoft Foundry Models](https://learn.microsoft.com/en-us/azure/foundry/concepts/deployments-overview)). Its deployment types (Global Standard, Data Zone, provisioned and so on, step 8.1) apply only to serverless API deployments. Open-source and custom models on managed compute don't use them ([Deployment types for Microsoft Foundry Models](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/deployment-types)).
- **Models for each role.** The Foundry catalog has general models such as `gpt-5-mini` and `gpt-5-nano` for the answer and rewrite roles. It also has code models such as `gpt-5.1-codex-mini`, which supports the Responses API only, not Chat Completions ([Foundry Models sold by Azure](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/models-sold-directly-by-azure)). So a code model in the flow also means a second API shape to support.
- **Small models.** Learn describes small language models as having fewer than 10 billion parameters (Phi-4-mini has 3.8 billion). They suit well-defined, narrow tasks, and they are cheaper and faster to run ([Small and large language models](https://learn.microsoft.com/en-us/azure/aks/concepts-ai-ml-language-models)). That is why the rewrite role can go to one.

**The code-model role.** Northbank turns "card or loan answers since 2026" into an OData `$filter`. That is code with a formal grammar, so `routeTask` sends it to the filter role, which only a code model fills, and gives the reason. The scorecard picks the code model on the same quality, P95 and cost terms as every other role. Here quality means the share of generated filters that pass the check and match the expected filter on your labelled set.

Generated code is untrusted output, like a retrieved document. `checkGeneratedFilter` never executes or evaluates it; it only reads it as a string, and it fails closed:

- The output must be text, at most 400 printable ASCII characters. A newline, a control character or a look-alike letter is refused.
- It must pass step 2.3's `validateFilter` against the index schema. So `or true`, `search.ismatch(...)`, comments, `;`, code fences, unbalanced quotes and an unknown field are all refused.
- It may use only the fields the user may filter on. The approval and expiry fields are the server's to enforce, so the generated filter can't use them.
- Whatever passes is and-ed behind step 2.3's governance filter. That filter is the server's own, and `filterPolicyProblems` checks it with the same checker at startup and before every use: if it doesn't pass, no generated filter is used. The check reads the policy once into a copy, and the filter it sends is built from that copy, so the governance filter that is checked is the one that is sent. A generated filter can only narrow the governed set, never widen it. Any failure means no filter and no query, never a query without the user's filter.

`odata.ts`, `schema.ts` and `filter.ts` are copies of step 2.3's tokenizer, index model and filter checker.

**What stays outside this step.**

- **No live deployment is called.** The code model is a deterministic fake that returns recorded outputs, so the step costs nothing. A live model call is asynchronous (the Responses API returns a promise), so a real `CodeModel` is awaited first and the resolved text goes to `checkGeneratedFilter`. The checker refuses a promise itself as output that isn't text. Consuming a second live deployment would bill tokens per request, and it would need the course's cost notice and the owner's approval.
- **Multimodal models are out of scope for this course.**

**In production.** Replace point estimates with ranges (best/worst case per value), compute the weight at which the winner flips exactly, and record the scorecard as an ADR in `docs/architecture/`.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Select, deploy, and evaluate Microsoft Foundry models](https://learn.microsoft.com/en-us/training/modules/model-catalog-evaluate/) · module · about 50 min · alongside this step. Comparing catalog models on quality, safety, cost and performance benchmarks, then evaluating the choice, with an exercise.
> - [Choose a custom AI agent development path](https://learn.microsoft.com/en-us/training/modules/choose-ai-agent-development-path/) · module · about 40 min · alongside this step. The build-or-buy side of the decision: Copilot Studio, Foundry and the Agents SDKs compared against business and technical criteria.
<!-- learn:end -->

## Check questions

```question
prompt: "You must choose between a frontier hosted model, a small hosted model and a self-hosted open-weights model for a client-facing assistant in an EU bank. How do you make and defend the decision?"
answer: "Gate on non-negotiables: residency, processing terms, security review, regional availability and licence. Then score quality on your own labelled set, cost at forecast volume, P95 latency, operability and exit cost with agreed weights, showing raw values. Run a sensitivity analysis and revisit at a set date behind an abstraction."
explanation: >-
  The outline after these questions lists the points a strong answer covers.
```

```question
prompt: "A scorecard winner changes when one weight moves by five points. What do you do?"
options:
  - "Pick the winner anyway"
  - "Treat the decision as fragile and gather better data on that criterion before committing"
  - "Remove the criterion"
  - "Average the two winners"
answer: "Treat the decision as fragile and gather better data on that criterion before committing"
explanation: >-
  Sensitivity analysis tells you where more evaluation or real latency tests are worth the time.
```

```question
prompt: "Why show raw values next to normalised scores?"
answer: "Normalisation hides magnitude and units. Raw values let reviewers audit the numbers and challenge the scaling, so the scorecard is evidence and not just a ranking."
explanation: >-
  A defensible decision is one someone else can recompute.
```

```question
prompt: "text-embedding-3-large scores higher Recall@5 than text-embedding-3-small on your labelled set. Can you point the Northbank vectorizer at it and keep the index?"
answer: "No. At its default 3,072 dimensions it doesn't match the 1,536-dimension field. Even at 1,536 dimensions its vectors are in a different embedding space, so every document has to be re-embedded into a new index or field before queries can use it. Count that reindex, and the higher per-request cost, in the decision."
explanation: >-
  Equal dimensions are necessary, not sufficient: the index and the query vectorizer must use the same model.
```

```question
prompt: "A small model is a third of the cost and twice as fast as the chat model, but its groundedness pass rate on the labelled set is 0.78 against a bar of 0.85. Should it answer Northbank questions?"
answer: "No. Quality is a threshold for the answer role, so the small model is rejected whatever its cost and speed. It can still win a different role, such as query rewriting, where its bar is met."
explanation: >-
  Thresholds per role stop a cheap model from buying its way past the quality bar.
```

## Model answer outline

- Gate on non-negotiables: data residency and processing terms, security review, availability in the required region, licence.
- Criteria from requirements: task quality on *our* labelled set, cost at forecast volume (step A3.3, Cost models: RAG vs fine-tuning vs long context), P95 latency (step A3.2, Latency budgets and P95 composition), operability (on-call, upgrades, GPUs), vendor lock-in and exit cost.
- Weighted scorecard with agreed weights; show raw values next to normalised ones so the numbers are auditable.
- Sensitivity analysis: name the weight changes that flip the winner; if the decision is fragile, gather better data on that criterion (bigger eval set, real latency tests).
- Per role in the flow (answer, rewrite, embedding): quality, P95 and cost thresholds first, then the scorecard. For embeddings, the dimensions must match the index, and a different model means a full re-embed and reindex.
- Build vs buy: buying wins on time-to-value and operations; building wins when control, residency or unit cost at scale dominate. Revisit at a set date; design an abstraction so switching is cheap.

## Hands-on

Implement in `index.ts`:

- `normaliseWeights(criteria)` → weights by name summing to 1; throw `RangeError` for a negative weight or when all are zero.
- `scoreOptions(options, criteria)` → `{ ranking, eliminated, winner }`:
  - an option is eliminated at the first criterion (in order) whose raw value is below `min` (`"below-min"`) or above `max` (`"above-max"`);
  - normalise each criterion over eligible options: `(v − low) / (high − low)`, inverted for `lower-is-better`, and 1 for everyone when `high === low`;
  - score = Σ normalised weight × normalised value; ranking highest first (ties by name); `winner` is the top name or `null`;
  - throw `Error("option <name> has no value for <criterion>")` for a missing value.
- `sensitivity(options, criteria, change = 0.2)` → `{ baseWinner, robust, flips }`: for each criterion in order, multiply its weight by `1 + change` (`"increase"`) then `1 − change` (`"decrease"`), re-score, and record each changed winner. Throw `RangeError` unless `0 < change < 1`.
- `embeddingFit(candidate, field)` → `{ fits, reindex, reasons }`: the candidate's dimensions must equal the vector field's; a different model at the same dimensions fits but needs a reindex.
- `thresholdFailures(candidate, threshold, field)` → every miss: a model kind that can't fill the role, quality below the bar, P95 or cost above it, and for embeddings the dimension check.
- `northbankScorecard(candidates, field?, thresholds?)` → per role (`answer`, `rewrite`, `embed`, `filter`): `{ winner, ranking, rejected, reindex }`. Reject on thresholds, then score the rest on quality, P95 and cost with `scoreOptions`.
- `routeTask(task)` → `{ role, kinds, reason }` for `answer-question`, `rewrite-query`, `embed-text` and `generate-filter`. Read only an own string `type`. Anything else gets `role: null` and an "unknown task" reason, never a guess.
- `checkGeneratedFilter(output, policy)` → `{ ok, filter, problems }`, as described above. Never throw, never execute the output, and check the length before parsing.
- `filterPolicyProblems(policy)` → the server's own policy problems: no fields or allowedFields list, an empty governance filter, or a governance filter that fails `validateFilter`. Call it at startup; `checkGeneratedFilter` runs the same check first. Never throw.
- `generateFilter(model, request, policy)`: route to the filter role, call the model inside a `try`, and check its output. A model that throws gives no filter.

## Recap and next

You can gate on non-negotiables, build an auditable weighted scorecard, test its sensitivity, choose a model per role in the Northbank flow against quality, latency and cost thresholds, check that an embedding model fits the index, route a code task to a code model and check its output fail-closed before any query uses it, and frame build-or-buy with an exit plan. **Next:** step A3.8 (Design review) reviews a full design for missing controls.
