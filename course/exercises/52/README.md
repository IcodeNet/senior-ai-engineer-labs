# Recap: what we learned

Module 8 turns governed search into Northbank's grounded answer API: `POST { question }` returns a cited answer or a reasoned "I don't know", never a confident sentence with nothing behind it. This recap goes back over each step: the failure it prevents, how the course builds it, and what changes when the API serves real customers.

There is no hands-on in this step. `notes.md` is yours to fill in: for each step, write the one decision you would explain in a design review.

## What each step solved

### 8.1 · Retrieval vs generation, and an evidence prompt with citations

- **The problem.** When an answer is wrong, a team that can't say whether retrieval missed the passage or the model ignored it changes the wrong thing: a new prompt for a retrieval miss, more chunks for a model that doesn't use its sources.
- **Our approach.** Two stages with a contract between them: evidence selected in rank order within a token budget, each chunk once, wrapped as numbered `<source id=S1>` blocks with the system rules to cite and abstain, and every `[S1]` resolved back to a `sourceUri`.
- **In production?** Yes. Log the evidence the model actually received with each answer (ids, not text, where the content is sensitive) so that a wrong answer can be diagnosed from the trace. Size the budget from the model's context and cost, and keep it in configuration that the quality gate from Module 7 measures.

### 8.2 · Empty results and "I don't know"

- **The problem.** A bank FAQ that answers every question invents fees and limits for the ones its content doesn't cover; one that refuses too often loses users who had a perfectly answerable question.
- **Our approach.** Three outcomes with reasons: abstain before the model on no results or a top reranker score below 2, recognise the model's own I-don't-know sentence as an abstention, and measure both wrong answers and wrong refusals on the labelled set.
- **In production?** Yes, and tune the reranker cut-off on the held-out set rather than picking it by eye: 2 on the 0–4 scale is a starting point, not a constant. Track the abstention rate by reason on a dashboard, give users a next step (a link or a human) when the API abstains, and review a sample of abstentions each week for answerable questions.

### 8.3 · Zod validates structure, not truth

- **The problem.** "The response passed schema validation" gets reported as "the response is right", and a well-formed `29.9% EAR [S2]` that S2 never says goes straight to a customer.
- **Our approach.** Structured outputs with a strict JSON schema, then zod for shape, types, sizes, strict keys and cross-field rules, then evidence checks: every citation was offered, every `[Sx]` in the text is listed, and every number appears in a cited source. Anything that fails is rejected, never repaired.
- **In production?** Yes, keep both layers. Strict structured outputs require every field and `additionalProperties: false`, and don't support keywords such as `maxLength` or `maxItems`, so length and count limits belong in zod. The number check catches the most damaging errors in a bank cheaply; claims that aren't numbers still need the groundedness evaluator from step 7.3 in the quality gate.

### 8.4 · The grounded answer API

- **The problem.** The components are easy to get right one at a time, and the service is where they get bypassed: a shortcut for empty results, a repair of bad JSON, an error message that leaks an endpoint.
- **Our approach.** One service that composes readQuestion, governed keyless semantic search, abstention, the evidence prompt, structured outputs, zod and the evidence checks, with one response shape, a reason on every abstention, a 502 without details when a dependency is down, and tests that pin the contract offline with fakes and live on Azure.
- **In production?** Yes, this is the shape of the production API, with the platform around it: authentication and rate limits at the gateway, timeouts and a retry budget on search and the model, tracing with the reason codes, and the Module 7 gate on every change. Keep the fake-model tests in CI, because they are the only tests that can force every failure path on demand.

## Check questions

```question
prompt: "Customers report that the API says \"I don't know\" to \"Can I increase my overdraft limit?\", which the FAQ answers. The logs show reason `low-relevance` with a top reranker score of 1.8. Where do you look first, and what don't you do?"
answer: "At retrieval: whether the right passage is in the hits and how it scores, then the chunking and semantic configuration for that page. Don't lower the threshold for everyone because of one question; check the change on the held-out set through the gate."
explanation: >-
  The reason code puts the failure before the model. A global threshold change trades one wrong refusal for wrong answers elsewhere.
```

```question
prompt: "A colleague proposes repairing invalid model JSON with a second model call instead of abstaining, to raise the answer rate. What is your answer?"
answer: "Measure first: invalid output should be rare with strict structured outputs, so a high `invalid-model-output` rate points at the prompt, the schema or the deployment. If a retry is justified, make it a bounded retry of the same request that goes through every check again, never a repair that bypasses zod and the evidence checks."
explanation: >-
  A repair step is a new, unchecked generator. Fail closed, and let the abstention rate by reason show where to invest.
```

```question
prompt: "Which parts of Module 8 still protect a customer if the model writes a fluent answer with a wrong fee and a real citation?"
answer: "The number check (the fee must appear in a cited source) rejects it at request time, and the groundedness evaluator in the quality gate catches the pattern across the set before a release. Schema validation alone would let it through."
explanation: >-
  Structure, evidence checks and evaluation are separate layers because each one catches what the others can't.
```

## Further reading

- [Retrieval-augmented generation in Azure AI Search](https://learn.microsoft.com/en-us/azure/search/retrieval-augmented-generation-overview)
- [Safety system messages](https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/system-message)
- [Azure OpenAI reasoning models](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/reasoning)
- [Manage Azure OpenAI quota](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/quota)
- [Semantic ranking: reranker scores from 0 to 4](https://learn.microsoft.com/en-us/azure/search/semantic-search-overview)
- [Foundry RAG evaluators: groundedness and relevance](https://learn.microsoft.com/en-us/azure/foundry/concepts/evaluation-evaluators/rag-evaluators)
- [Connect your app using identities (keyless)](https://learn.microsoft.com/en-us/azure/search/search-security-rbac-client-code)

**Microsoft Learn: training, credentials and guides**
- [Develop generative AI apps in Azure](https://learn.microsoft.com/en-us/training/paths/develop-ai-solutions-azure-openai/) (learning path, six modules: planning, model choice, the Foundry SDK, tools, optimization and responsible AI)
- [Select, deploy, and evaluate Microsoft Foundry models](https://learn.microsoft.com/en-us/training/modules/model-catalog-evaluate/) (module with an exercise: benchmarks, deployment and evaluation)
- [Large language model end-to-end evaluation](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/rag/rag-llm-evaluation-phase) (Azure Architecture Center: evaluating grounded answers)

**Next:** Module 9 builds the React FAQ app on this API, with citations and safe rendering.
