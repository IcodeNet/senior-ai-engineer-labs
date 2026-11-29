# 89 · Cost models: RAG vs fine-tuning vs long context

*Advanced A3 · Architecture and interview drills · step 3 of 8 · Track: TypeScript*

> **Cost notice.** This step is offline: it uses deterministic fakes, makes no Azure or model calls and costs nothing.

## Concept

"Should we use RAG, fine-tune a model, or just put everything in a long context window?" is partly a quality question and partly a **cost-shape** question. Each architecture has a different mix of fixed and variable cost:

- **RAG**: a fixed monthly search service and indexing pipeline, plus per query a few thousand input tokens of retrieved context and a small retrieval cost.
- **Fine-tuning**: a one-off training cost (amortised until the next retrain because knowledge goes stale) and often hourly hosting for the tuned model, but short prompts per query.
- **Long context**: no fixed infrastructure, but tens of thousands of input tokens per query; prompt caching makes repeated context cheaper, not free.

Why a senior engineer cares: the Search foundation has a cost model already. A search service bills per search unit per hour (steps 17 and 63), and tokens bill per call. Comparing designs means putting fixed and variable costs on one chart.

## Theory

Writing each as `total = fixed + variablePerQuery × queries` lets you rank them at a given volume and find the **break-even volume** where two lines cross: `q = (fixedB − fixedA) / (variableA − variableB)`, which only exists when it is positive.

Prices in the tests are placeholders. Verify current pricing for your model, region and agreement; caching discounts and hosting fees vary by provider.

**In production.** Add a quality-adjusted cost (cost per correct, cited answer), model a hybrid (fine-tuned small model plus RAG) and plot total cost against volume for all three.

## Check questions

```question
prompt: "Your team proposes fine-tuning a model on 5,000 internal policy documents instead of building RAG \"because it will be cheaper per query\". How do you evaluate that claim?"
answer: "Separate capability from cost. Fine-tuning teaches style and format but is poor at changing facts, and it gives no citations or access control. Then model fixed and variable cost at expected and 10× volume, including retraining and evaluation per document change, and find the break-even and the assumption that flips it."
explanation: >-
  The outline after these questions lists the points a strong answer covers.
```

```question
prompt: "Which requirement rules out fine-tuning as the only way to answer Northbank policy questions?"
options:
  - "Lower latency"
  - "Citations and per-document access control"
  - "A friendlier tone"
  - "Fewer tokens"
answer: "Citations and per-document access control"
explanation: >-
  Governance needs to know which document an answer came from and who may see it (Module 6).
```

```question
prompt: "What does a sensitivity analysis add to a cost model?"
answer: "It shows which assumption flips the decision, such as volume, chunk count, cache hit rate or retrain frequency, so the team knows what to measure before committing."
explanation: >-
  A recommendation that flips on an unmeasured assumption is a guess.
```

## Model answer outline

- Separate the questions: fine-tuning teaches style and format well but is poor at injecting changing facts and gives no citations or access control; RAG gives provenance, freshness and per-document permissions.
- Build the cost model: fixed (search service, training amortised over retrain cadence, hosting) vs variable (tokens per query × prices). Show totals at expected and 10× volume and the break-even point.
- Include hidden costs: retraining when documents change, evaluation runs per retrain, index rebuilds, cache hit-rate assumptions for long context.
- Sensitivity: which assumption flips the decision (volume, chunk count, cache hit rate, retrain frequency)?
- Typical conclusion: RAG for facts that change and need citations; fine-tune a small model for format/tone or classification on top; long context for small, stable corpora or prototypes.

## Hands-on

Implement in `index.ts`:

- `monthlyCost(arch, queriesPerMonth, prices)` → `{ name, variablePerQuery, fixedMonthly, totalMonthly, perQuery }`:
  - RAG: `(prompt + retrieved) × input + output × outputPrice + retrievalCostPerQuery`; fixed = `fixedMonthly`.
  - Fine-tune: `prompt × input + output × outputPrice`; fixed = `trainingCost / amortisationMonths + hostingPerMonth`.
  - Long context: cached context tokens (`contextTokens × cachedFraction`) at `cachedInput`, the rest of prompt and context at `input`, plus output; fixed = 0.
  - Prices are per million tokens. `perQuery` is `totalMonthly / queries` (`Infinity` at zero queries).
  - Throw `Error("no price for model <model>")`, `Error("no cached-input price for model <model>")` when caching is used without a cached price, and `RangeError` for negative queries, `amortisationMonths <= 0` or `cachedFraction` outside `[0, 1]`.
- `compareArchitectures(archs, queriesPerMonth, prices)` — breakdowns sorted cheapest first (ties by name).
- `breakEvenQueries(a, b, prices)` — the positive crossing volume, or `null` when slopes are equal or one option is cheaper at every volume.

## Recap and next

You can build fixed-plus-variable cost models for RAG, fine-tuning and long context, include the hidden costs, and find the break-even and the sensitive assumptions. **Next:** step 90 chooses a retrieval strategy from requirements.
