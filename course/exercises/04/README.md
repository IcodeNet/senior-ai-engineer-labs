# Recap: what we learned

Module 0 sets up the two habits the rest of the course depends on: specifications you can run, and money you can account for. Northbank's rule (only approved, in-date content reaches the model) drives every later module, but before any of that you need a machine that is ready and a clear idea of what the paid steps cost and how to prove they have stopped. This recap goes back over both steps: the problem each one solves, how the course handles it, and what a team does instead at work.

There is no hands-on in this step. `notes.md` is yours to fill in: for each step, write the one decision you would explain in a design review.

## What each step solved

### 0.1 · What you'll build and how this course works

- **The problem.** A course, or a team, where "it works on my machine" is the readiness check loses its first hour to the wrong Node.js version, a missing engine or a forgotten paid service, and nobody can say which.
- **Our approach.** Tests as the specification, starters that fail with `Not implemented`, and a readiness check split into probing the machine for plain `Facts` and a pure `readiness` function (`Readiness.Evaluate` in C#) that judges them: fail on what blocks the work, warn on what only later modules need, and always warn when a cost marker exists.
- **In production?** Yes, the split is the production pattern for any doctor or health check: probes at the edge, a pure decision you can unit-test, and messages that tell you the command to run next. At work the same check runs in CI and in a dev container, with the versions pinned in one place (`engines`, `.nvmrc`, the container image) rather than repeated in the check.

### 0.2 · Costs, setup and shutdown

- **The problem.** A dedicated search service bills every hour it exists, a budget only sends an email, and closing the laptop or deleting local files stops nothing, so the costly mistake is a service left running over a weekend.
- **Our approach.** A cost model of search units × hours × rate plus tokens, live list prices instead of hard-coded ones, typed confirmations for set-up and shutdown, and a banner that fails closed: the least certain marker wins, and only a clean verify of the recorded subscription clears it.
- **In production?** Mostly. Teams keep the same rules (no pause on a dedicated service, so delete it; budgets alert but don't cap) and enforce them with platform tools instead of a banner: a tag policy on every resource group, budgets with action groups, scheduled teardown of dev environments from infrastructure as code, and a cost review. Consider the Serverless tier for idle-heavy dev workloads, since it has no compute charge when idle, but it can't be converted to or from the dedicated tiers.

## Check questions

```question
prompt: "A teammate says the readiness check is overkill: \"just tell people to install Node 22\". What does the split into `Facts` and `readiness` buy you that a sentence in the README doesn't?"
answer: "A decision you can test without the machine: every combination (old Node, missing engine, a cost marker) is a unit test, the messages say what to run next, and the same function serves the CLI, CI and the workshop. A README sentence can't fail a build."
explanation: >-
  Probes are hard to test and decisions are easy. Keeping them apart makes the part that matters testable.
```

```question
prompt: "You finish a live step in Module 3 on Friday evening, run **Shut down Azure**, and the banner says \"Cost status unknown\" because the verify list call timed out. What do you do, and why does the banner refuse to clear?"
answer: "Run **Verify cost is zero** again, and if it keeps failing, check the portal for course-tagged groups and soft-deleted accounts in the recorded subscription. The banner fails closed: a check that didn't complete is not evidence that the resources are gone."
explanation: >-
  The expensive error is believing a service is deleted when it isn't. Uncertainty is shown as a warning, never as "all clear".
```

```question
prompt: "Your team's shared dev search service costs money all month but is used two days a week. What are your options, and what does each cost you?"
answer: "Delete it and recreate it from infrastructure as code when needed (no charge while deleted, but the index must be rebuilt), scale it down to the smallest configuration that works, or use a Serverless service for that workload (no compute charge when idle, only storage, but you can't later convert it to a dedicated tier). A budget alone doesn't help: it notifies and doesn't stop spending."
explanation: >-
  There is no pause on a dedicated service. The choice is between rebuild time, a smaller fixed cost and a different pricing model.
```

## Further reading

- [What is Foundry IQ (Azure AI Search)?](https://learn.microsoft.com/en-us/azure/search/search-what-is-azure-search)
- [Retrieval-augmented generation in Azure AI Search](https://learn.microsoft.com/en-us/azure/search/retrieval-augmented-generation-overview)
- Icode Workshop course authoring: `docs/course-authoring.md` in the [engine repository](https://github.com/IcodeNet/Icode-workshop)
- [Choose a pricing model and service tier](https://learn.microsoft.com/en-us/azure/search/search-sku-tier)
- [Try Azure AI Search for free](https://learn.microsoft.com/en-us/azure/search/search-try-for-free)
- [Service limits in Azure AI Search](https://learn.microsoft.com/en-us/azure/search/search-limits-quotas-capacity)
- [Azure Retail Prices API](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices)
- Step 3.1 (real Azure set-up), in this course
- [Foundry IQ (Azure AI Search) FAQ: you can't pause a service](https://learn.microsoft.com/en-us/azure/search/search-faq-frequently-asked-questions)


**Microsoft Learn: training, credentials and guides**
- [Get started with AI applications and agents on Azure](https://learn.microsoft.com/en-us/training/paths/introduction-to-ai-on-azure/) (learning path for beginners, eight modules, including Foundry IQ)
- [Microsoft Certified: Azure AI Apps and Agents Developer Associate](https://learn.microsoft.com/en-us/credentials/certifications/azure-ai-apps-and-agents-developer-associate/) (exam AI-103: the certification this course builds towards)

**Next:** Module 1 starts the search foundations: why an AI system needs retrieval at all.
