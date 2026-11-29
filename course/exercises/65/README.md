# 65 · Shut down, verify and capstone

*Module 11 · Operate and finish · step 3 of 3 · Track: TypeScript*

> **Cost notice.** The hands-on is offline and costs nothing. The shutdown deletes the course's Azure resources, which stops their charges; Verify only reads. If you never ran **Set up Azure**, nothing of the course bills; Verify can still confirm it.

## Concept

A course that creates cloud resources isn't finished when the last test passes. It's finished when nothing is left billing and you can show the evidence. This step closes Northbank in three parts: shut down and verify through the course actions, a capstone review across every module, and a completion check over everything you built.

```text
 Shut down Azure ──► deletes the recorded, course-tagged group; purges soft-deleted Azure OpenAI
       │             marks "resources may exist" first, in case the deletion is interrupted
       ▼
 Verify cost is zero ──► sweeps the recorded subscription: the group, every course-tagged group and resource,
       │                 soft-deleted accounts
       ├─ anything left  ──► banner stays ("may exist"), lists the leftovers
       ├─ check failed   ──► banner says "Cost status unknown"
       └─ sweep empty    ──► "✔ Verified: no course resources remain …" and only now the banner clears
```

Why a senior engineer cares: "I deleted it" is a claim; a verify that sweeps by tag, after the delete, is evidence. The same discipline applies to every environment you tear down at work.

## Theory

**Shutdown and verify are separate on purpose.** A deletion can be interrupted, can fail on one resource, or can leave a soft-deleted Azure OpenAI account that still holds its name and quota. So **Shut down Azure** writes a "resources may exist" marker *before* it deletes anything. It removes the marker only by running Verify at the end. Verify works in the subscription and resource group recorded at set-up, never in a name recomputed from whoever is signed in now.

**The banner fails closed.** Three marker files in `course/.azure/` drive the red banner: `env.json` (resources exist), `resources-may-exist.json` and `cost-status-unknown.json`. A copy of the record lives outside the checkout. If `course/.azure/` is deleted while resources may exist, the watcher and every command bring back a "Cost status unknown" banner. Only a Verify whose sweep is empty removes the markers and the outside record. Nothing else can clear the banner: not Status, not deleting the folder, and not a failed or partial shutdown.

**Budgets are not caps.** An Azure budget alert notifies you. It doesn't stop spending. The reliable controls are small tiers, a tagged resource group per environment, and a verified teardown.

**Completion is evidence too.** The completion checker treats "present and passing" as required, metrics as numbers that must be valid and on target, and evaluation scored on the questions you tuned against as not counting. The course is complete only when every artefact passes *and* cost is verified zero.

### Shut down and verify (do this now)

1. In the **Actions** tab, run **Shut down Azure**. It lists what it will delete and asks you to type the resource group name. Typing anything else, or cancelling, deletes nothing, and charges continue.
2. Watch the banner: during the deletion it reads "Paid course Azure resources may exist".
3. Shutdown ends by running **Verify cost is zero**. Run Verify again yourself from the Actions tab, or with `npm run azure:verify` in `course/`. Only when it prints `✔ Verified: no course resources remain … This course incurs no further charges there.` does the banner clear.
4. If Verify lists leftovers, the banner stays. Run Shut down again, then follow lesson 23's steps for leftovers. If it reports "Cost status unknown", sign in to the subscription you used (`az login`, `az account set --subscription <id>`) and verify again.

If you never set up Azure, there is nothing to shut down. Verify needs `az login`; without a set-up record it sweeps the signed-in subscription for course-tagged resources and reports what it finds.

## Check questions

```question
prompt: Shutdown deleted the resource group, but the banner still reads "resources may exist". What do you do?
options:
  - Delete course/.azure so the banner goes away
  - Run Verify cost is zero, and if it lists leftovers, shut down again and handle them before verifying once more
  - Nothing; a deleted resource group can't bill
  - Run Azure status, which clears the banner when nothing is running
answer: Run Verify cost is zero, and if it lists leftovers, shut down again and handle them before verifying once more
explanation: >-
  Only a verify whose sweep is empty clears the banner. Deleting the folder brings back a "Cost status unknown"
  banner from the record outside the checkout, and Status never clears a banner.
```

```question
prompt: Why does Shut down Azure write a "resources may exist" marker before deleting anything?
answer: A deletion can be interrupted or fail part-way. Writing the marker first means the banner shows the true worst case until Verify proves nothing remains.
explanation: >-
  Fail-closed state: the system assumes cost until it has evidence of zero, never the other way round.
```

```question
prompt: Why is a soft-deleted Azure OpenAI account part of the sweep?
answer: Deleting the resource group soft-deletes the account rather than removing it. It keeps its name and quota until it is purged, so a clean teardown purges it and Verify checks that none remain.
explanation: >-
  "The group is gone" and "nothing remains" are different claims; the sweep checks the second.
```

```question
prompt: A teammate set an Azure budget of 10 USD and says the course can't cost more. Are they right?
answer: No. A budget sends alerts when spend crosses thresholds; it doesn't stop resources or spending. Deleting the resources, and verifying it, is what stops the charge.
explanation: >-
  Budgets are notification, not enforcement. Treat them as a backstop to a verified teardown.
source: handoff
```

```question
prompt: The completion checker reports Recall@5 of 0.92, measured on the questions you used to tune the hybrid weights. Why does it refuse to count it?
answer: A score on tuning data overstates quality, because the system was fitted to those questions. Only a held-out set estimates how it performs on new questions.
explanation: >-
  The same applies to groundedness and citation fidelity. Module 7 builds the held-out set.
```

## Capstone review

Interview-style questions across the course. Answer each one aloud first, as you would in an interview, then reveal the answer. A question tagged "planned" covers a module the course plans; it tests the concept, which the earlier modules introduce.

```question
prompt: (Module 1) Why does BM25 give less credit to the tenth occurrence of "overdraft" in a chunk than to the first?
answer: Term-frequency saturation, controlled by k1. Each extra occurrence adds less, so repeating a word can't dominate the score, and length normalisation (b) stops long chunks winning just by being long.
explanation: >-
  Saturation and length normalisation are the two ideas that separate BM25 from raw TF-IDF.
```

```question
prompt: (Module 2) A field must be used in $filter but never returned to callers. Which attributes do you set?
answer: filterable true and retrievable false. Searchable, sortable and facetable stay off unless a query needs them, because each attribute adds storage and constrains schema changes.
explanation: >-
  Attributes are a contract: they decide what queries can do and what a rebuild costs later.
```

```question
prompt: (Module 3) What is the difference between an index, an indexer and a skillset?
answer: The index stores searchable documents. An indexer pulls from a data source into the index on a schedule. A skillset enriches content during indexing, for example with language detection, key phrases or embeddings.
explanation: >-
  Push loading needs only an index; pull loading uses an indexer, with an optional skillset.
source: handoff
```

```question
prompt: (Module 4) Why must the embedding model and dimensions at query time match the ones used at index time?
answer: Vectors from different models, or with different dimensions, live in different spaces. Similarity between them is meaningless, or the query is rejected because the dimensions don't match.
explanation: >-
  A vectorizer on the index keeps query embedding in step with index embedding.
```

```question
prompt: (Module 5) Is the semantic ranker the same as vector search?
answer: No. It reranks a candidate set that a keyword or hybrid query already retrieved (the top 50), using a language model, and can add captions and answers. It doesn't retrieve on its own.
explanation: >-
  Hybrid retrieval with RRF, then semantic reranking, is a common production pipeline.
source: handoff
```

```question
prompt: (Module 6) Why must the approved-only filter be enforced on the server, not in the client or the prompt?
answer: The client and the prompt are controlled by the caller or influenced by retrieved text. Only a server-side filter that no caller can widen guarantees that unapproved or out-of-date content never reaches the model.
explanation: >-
  "Tell the model to ignore unapproved documents" is not a control; a filter on the query is.
source: handoff
```

```question
prompt: (Module 7) Which needs labels for all relevant documents, Precision@5 or Recall@5?
answer: Recall@5. Its denominator is every relevant document for the question, so you must know them all. Precision@5 needs judgements only for the five documents returned.
explanation: >-
  Incomplete labels inflate recall estimates, which is why labelled sets need care.
source: handoff
```

```question
prompt: (Module 8) Your answer API validates every response with a zod schema. What does that prove?
answer: That the response has the right structure. It doesn't prove the answer is correct, grounded in the evidence or current; citation checks and evaluation do that.
explanation: >-
  Schema validation is necessary hygiene, not a truth test.
source: handoff
```

```question
prompt: (Module 9, planned) Why render retrieved text and model output as text rather than HTML in the FAQ app?
answer: Retrieved or generated content can carry markup, scripts or tracking images. Rendering it as HTML turns content injection into cross-site scripting or data exfiltration in the user's browser.
explanation: >-
  Allow-list link hosts and escape everything else.
```

```question
prompt: (Module 10, planned) What distinguishes a RAG Q&A system from an agent?
answer: RAG retrieves and answers. An agent also chooses and calls tools that can take actions, so it needs authorization per tool, user confirmation for side effects, and an audit record of every call.
explanation: >-
  Search becomes one tool among several, and authority stays with the server, not with the model.
source: handoff
```

```question
prompt: (Module 11) A stakeholder wants 99.9% availability for queries and indexing on Northbank. What is the smallest change, and its cost effect?
answer: Three replicas, the read-write SLA floor. Units are replicas × partitions, so with one partition the hourly bill triples.
explanation: >-
  State the cost of the SLA in the same sentence as the SLA.
```

## Hands-on

`requirements.ts` lists the artefacts a finished course contains: governance (schema, server filter, trimming, keyless plan, injection defence), evaluation (bake-off, retrieval metrics, groundedness, with targets and held-out sets) and operations (capacity plan, alerts), plus the cost marker paths. Implement in `index.ts`:

- `checkArtefact(requirement, report)`: missing, failing, invalid metric, below target, not held out, or pass.
- `costState(snapshot)`: verified zero only with no markers and no outside record; fail closed otherwise.
- `checkCompletion(snapshot)`: every item, counts of outstanding items per kind, and `complete` only when everything passes and cost is verified zero.

The checker runs on a snapshot you pass in. It reads no files and calls no service, so the tests drive it with finished, incomplete and still-billing courses.

## Recap and next

You have shut the course down, proved cost is zero with a verify the banner trusts, reviewed every module in interview form, and built a checker that treats completion as evidence. With Module 11 the foundation is complete: a governed, measured, monitored Northbank Support that costs nothing once it is torn down. **Next:** the advanced modules, starting with A1 at step 71, take agents, production AI and architecture drills further.

## Further reading

- [Delete an Azure resource group](https://learn.microsoft.com/en-us/azure/azure-resource-manager/management/delete-resource-group)
- [Recover or purge deleted Azure AI services resources](https://learn.microsoft.com/en-us/azure/ai-services/manage-resources)
- [Create and manage budgets (alerts, not caps)](https://learn.microsoft.com/en-us/azure/cost-management-billing/costs/tutorial-acm-create-budgets)
- [Reliability and the SLA for Azure AI Search](https://learn.microsoft.com/en-us/azure/reliability/reliability-ai-search)
