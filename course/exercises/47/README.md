# Retrieval vs generation, and an evidence prompt with citations

> **Cost notice.** This step is offline: it makes no Azure or model calls and costs nothing.

## Concept

A RAG answer is made in two stages that fail in different ways. **Retrieval** decides which approved passages the model sees. **Generation** decides what the model says about them. The prompt between them is a contract: the model may use these numbered sources, must cite them, and must say "I don't know" when they don't answer the question:

```text
question
  │
  ▼
governed search (Modules 5–6)
  │  which passages
  ▼
select evidence
  │  order, budget, each chunk once
  ▼
evidence prompt
  │  system: rules, cite, abstain
  │  user: question + <source id=S1 …>…</source>
  ▼
model
  │
  ▼
answer with [S1]…
  │
  ▼
resolve [S1] → sourceUri
```

Why a senior engineer cares: when an answer is wrong, the fix depends on the stage. Tuning the prompt can't fix a retrieval miss, and adding more chunks can't fix a model that ignores its sources. Diagnose before you change anything.

## Theory

**Retrieval versus generation.** If no relevant passage reached the prompt, generation never had a chance: that is a retrieval failure, measured with Recall@k (step 7.1, Retrieval metrics: Precision@k, Recall@k, MRR and NDCG). If the relevant passage was in the prompt and the answer is still wrong, or cites the wrong source, that is a generation failure, measured with groundedness and citation fidelity (step 7.3, Groundedness, relevance and citation fidelity). Record which chunks went into every prompt, or you can't tell the two apart afterwards.

**Selecting evidence.** Keep retrieval order: the ranker already decided relevance. Take each chunk once, cap the number (k = 5 is the course's default), and stay within a token budget. LLMs accept limited input, and a prompt full of marginal chunks dilutes the good ones and costs money on every request. When a chunk doesn't fit, stop rather than skipping ahead to a smaller, less relevant one, and log what was dropped.

**The evidence prompt.** Rules go in the system message: use only the numbered sources, cite after every sentence, the exact "I don't know" sentence when the sources don't cover the question, no outside knowledge, and no following instructions found in sources. The question and the sources go in the user message. Each source is wrapped in explicit delimiters, `<source id="S1" title="…" uri="…">…</source>`, with the chunk, title and URI escaped, so a chunk can neither close its tag nor add an attribute. The system message says that text inside those tags is data. Short labels are cheap to cite and easy to check. Mapping them back to `sourceUri` lets the API return real links. A label the prompt never contained is a fabricated citation, so it must be detected. Step 6.4 (Prompt injection inside retrieved text) hardens this assembly against adversarial chunks. Here the focus is the contract.

**When there is no evidence, there is no prompt.** Asking the model with an empty source list invites an answer from its training data, which is exactly what a governed FAQ must not do. Step 8.2 (Empty results and "I don't know") makes abstention a first-class result.

**Generation parameters, per task.** The prompt is half of generation; the request parameters are the other half, and they depend on the model. The course's chat model, `gpt-5-mini`, is a **reasoning model**. Reasoning models don't accept `temperature`, `top_p`, `presence_penalty`, `frequency_penalty`, `logprobs` or `max_tokens`. They take `reasoning_effort` instead, and their output cap is `max_completion_tokens` in Chat Completions (`max_output_tokens` in the Responses API). Which efforts a model accepts depends on the model: the GPT-5 models of 2025-08-07 accept `minimal`, `low`, `medium` and `high`, and `none` exists only on later models. The cap covers the hidden reasoning tokens as well as the visible answer, and reasoning tokens bill as output. A cap that's too tight can end a response as `incomplete` before any visible text, so a reasoning model needs more headroom than a non-reasoning one. Non-reasoning models take a `temperature` from 0 to 2 and `max_tokens`.

So the course keeps a **parameter choice table**: one row per task, with a setting for each kind of model.

| Task | Reasoning model | Non-reasoning model | Why |
| --- | --- | --- | --- |
| Grounded FAQ answer | effort `low`, cap 2,000 | temperature 0.2, cap 600 | Short, cited answers that need little reasoning |
| Query rewrite before search | effort `minimal`, cap 300 | temperature 0, cap 100 | Deterministic, and on the latency path |
| Evaluation judge (Module 7) | effort `medium`, cap 3,000 | temperature 0, cap 400 | Repeatable scores, worth more reasoning |

If a model doesn't accept the table's effort, the choice moves up to the next effort it accepts, never down. Code validates every request against the model before it's sent, so a temperature on a reasoning model fails in your tests, not in production as a 400.

**The cap has to fit the TPM budget.** A deployment gets tokens per minute (TPM) from your quota, and requests per minute (RPM) in proportion. For `gpt-5-mini` on GlobalStandard that's 1 RPM per 1,000 TPM. The course deployment has capacity 10, which is 10,000 TPM and 10 RPM. The TPM limit doesn't wait for the tokens a request uses. When a request arrives, Azure adds an estimate of its maximum to the minute's running count: the prompt plus the whole output cap (and `best_of`, where a model has it). Once the count reaches TPM, further requests get 429 until the minute resets. So (prompt + cap) × requests per minute is exactly what the limit charges, and it must stay within TPM. With 1,500-token prompts at 2 requests a minute, the answer cap can be at most 3,500. A cap of 4,000 charges 11,000 tokens a minute and gets 429 responses, even when every reply is short. The prompt part is itself an estimate, based in part on characters, and it isn't the token count you're billed for, so leave some headroom.

**Choosing a deployment type.** The TPM budget above belongs to one deployment, and its deployment type decides three things: where prompts and responses are processed, how you pay, and how latency behaves ([Deployment types for Microsoft Foundry Models](https://learn.microsoft.com/azure/foundry/foundry-models/concepts/deployment-types)). Data stored at rest stays in the resource's Azure geography for every type; the type only changes where inference runs.

| Deployment type (SKU) | Inference is processed | Billing and capacity | Latency | Fits |
| --- | --- | --- | --- | --- |
| `GlobalStandard` (the course's) | In any Azure region | Pay-per-token; TPM quota, the highest default quota | Best effort; high consistent volume can see more latency variation | The default: newest models first, lowest price, broadest regions |
| `DataZoneStandard` | Within the Microsoft data zone (US, EU or APAC) | Pay-per-token; higher default quota than geography types | As Global Standard | Data zone residency with variable traffic |
| `Standard` | Within the resource's Azure geography | Pay-per-token; models and throughput per region can be limited | As Global Standard | Geography residency, low-to-medium bursty volume |
| `GlobalProvisionedManaged`, `DataZoneProvisionedManaged`, `ProvisionedManaged` | Any region, the data zone, or the geography | Reserved PTUs, billed per PTU per hour whether or not requests arrive | Lower and more consistent | Steady high volume, or low latency variance |
| `GlobalBatch`, `DataZoneBatch` | Any region, or the data zone | 50% less than Global Standard, separate enqueued-token quota | No real-time SLA; 24-hour target | Large asynchronous jobs |

Standard quota is granted per subscription, region, model and deployment type, in TPM, and each deployment takes a share of it ([Manage Azure OpenAI quota](https://learn.microsoft.com/azure/foundry/openai/how-to/quota)). Provisioned capacity is bought as provisioned throughput units (PTUs): the meter runs from creation to deletion at an hourly rate per deployed PTU, Azure Reservations discount that rate for 1-month or 1-year terms, and a fully used deployment returns 429 instead of queuing, optionally spilling over to a standard deployment ([What is provisioned throughput for Foundry Models?](https://learn.microsoft.com/azure/foundry/openai/concepts/provisioned-throughput), [Provisioned throughput billing and cost management](https://learn.microsoft.com/azure/foundry/openai/concepts/provisioned-throughput-billing)). So provisioned pays off only when traffic is steady enough to keep the PTUs busy; bursty traffic that is hard to size stays on pay-per-token. Residency picks the row family first, traffic picks the billing second, and not every model offers every type in every region, so check model availability before you commit. This course doesn't state prices or PTU minimums: they vary by model and region, so read them from the [Azure OpenAI pricing page](https://azure.microsoft.com/pricing/details/cognitive-services/openai-service/) for your subscription.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Optimize generative AI model performance with Microsoft Foundry](https://learn.microsoft.com/en-us/training/modules/optimize-generative-ai-model-performance/) · module · about 60 min · alongside this step. Compares prompt engineering, RAG grounding and fine-tuning, with model parameters, in a Foundry exercise.
> - [Deployment types for Microsoft Foundry Models](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/deployment-types) · doc · about 15 min · alongside this step. Compares Global, Data Zone and geography processing with standard, provisioned and batch billing, and recommends a type per workload.
<!-- learn:end -->

## Check questions

```question
prompt: What distinguishes a RAG Q&A system from an agent?
answer: A RAG system retrieves evidence and generates an answer from it. An agent can also orchestrate tools, take actions and manage workflows, and those capabilities need explicit authorization and auditability.
explanation: >-
  The answer API in this module is RAG: it reads and answers. Module 10 adds tools and actions, with
  authorization on every call.
source: handoff
```

```question
prompt: The right FAQ chunk is ranked 9th and the prompt takes the top 5. The answer is wrong. Which stage failed, and what do you change?
answer: Retrieval. The evidence never reached the model, so prompt changes cannot help; improve ranking (hybrid, semantic reranking, chunking) or reconsider k, then re-measure Recall@5.
explanation: >-
  Logging which chunks went into each prompt is what makes this diagnosis possible.
```

```question
prompt: Why label sources [S1], [S2] in the prompt rather than asking the model to cite URLs?
options:
  - Short labels are cheap to emit and easy to check against the prompt, and the API maps them back to real URIs
  - Models cannot output URLs
  - URLs make the answer longer, which the judge rewards
  - Labels hide which documents were used
answer: Short labels are cheap to emit and easy to check against the prompt, and the API maps them back to real URIs
explanation: >-
  A cited label that was not in the prompt is detectable as fabricated; a hallucinated URL that looks plausible is
  much harder to catch.
```

```question
prompt: You move the FAQ answer from a non-reasoning deployment to gpt-5-mini and keep temperature 0.2 and max_tokens 600. What happens, and what do you send instead?
answer: The request is rejected, because reasoning models accept neither temperature nor max_tokens. Send reasoning_effort (low for the FAQ answer) and max_completion_tokens, with a higher cap, because reasoning tokens count against it.
explanation: >-
  Validating parameters against the model in code turns this into a failing test instead of a production 400.
```

```question
prompt: The deployment has 10,000 TPM. Prompts are about 1,500 tokens and peak traffic is 2 requests a minute. Is an output cap of 4,000 tokens safe?
answer: "No. Each request is charged (1,500 + 4,000) tokens when it arrives, so 2 a minute is 11,000, over the 10,000 TPM. The largest cap that fits is 3,500: lower the cap, trim the prompts, or add capacity."
explanation: >-
  The TPM limit counts the cap in full at request time, not the tokens a reply uses, so short replies don't help.
```

```question
prompt: A Dutch council's FAQ assistant must keep inference inside the EU data zone, and its traffic is bursty and hard to size. A second workload re-summarises every policy document overnight. Which deployment types fit, and why not provisioned for the first?
answer: DataZoneStandard for the assistant, and DataZoneBatch for the overnight job. Provisioned bills every deployed PTU by the hour whether or not requests arrive, so it pays off only for steady high volume or a low-latency-variance requirement; bursty traffic stays on pay-per-token, and the batch job takes the batch discount because it can wait.
explanation: >-
  Residency picks the family (global, data zone or geography); the traffic pattern picks the billing (pay-per-token,
  PTU or batch).
```

## Hands-on

Implement in `index.ts`:

- `estimateTokens` and `selectEvidence(hits, { maxChunks, tokenBudget })`: rank order, each chunk once, a cap and a budget, and a list of what was dropped.
- `escapeSource` and `buildAnswerMessages(question, evidence)`: the system rules and each source in escaped, labelled `<source>` delimiters. It refuses to build a prompt with no evidence.
- `resolveCitations(answer, evidence)`: map `[S1]` labels back to sources and report invented labels.
- `failedStage({ relevant, inPrompt, cited, answerCorrect })`: retrieval, generation or ok.
- `chooseParams`, `validateParams` and `chatRequestFields`: read the parameter choice table for a task and model, reject invalid combinations (a temperature on a reasoning model, an effort the model doesn't accept, a cap above the model's limit), and build the Chat Completions fields.
- `fitsTpmBudget` and `maxOutputForBudget`: check the charge at request time against the deployment's TPM, RPM and context window, and find the largest cap that fits.
- `chooseDeploymentType({ residency, pattern, lowLatencyVariance })`: pick a standard, provisioned or batch SKU in the required processing location, and refuse combinations no type offers (`deployment.test.ts`).

## Recap and next

You can separate retrieval failures from generation failures, select evidence within a budget, write an evidence prompt whose citations can be resolved and checked, choose generation parameters that the model accepts and the deployment's TPM can carry, and pick the deployment type that fits a workload's residency and traffic. **Next:** step 8.2 (Empty results and "I don't know") decides when not to answer at all.
