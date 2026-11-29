# Set up Azure (once for Modules 3–6, 8 and 10)

The live tests in Modules 3–6, 8 and 10 run on one set of course resources. You create them once, use them across those modules, and shut them down and verify that cost is zero whenever you stop, not only at the end. Step 3.1 explains the design; this page is the runbook.


Everything runs from the **Actions** tab of the output panel, group **Module 3 · Azure**. Each action runs a course script (`npm run azure:*` in `course/`) and streams its output there; each also works from a terminal in `course/`.

**Prerequisites.**
- An Azure subscription you may spend a few dollars in, which allows Azure OpenAI and Azure AI Search Basic.
- **Owner**, or **Contributor plus User Access Administrator** (or Role Based Access Control Administrator), **at subscription scope**. Set-up creates role assignments, which Contributor alone cannot; shutdown purges the soft-deleted Azure OpenAI account, which needs `Microsoft.CognitiveServices/locations/resourceGroups/deletedAccounts/delete` at subscription level.
- The [Azure CLI](https://aka.ms/azure-cli), signed in as a user (not a service principal). The scripts use your `az` login for everything and never ask for or store a key:

  ```sh
  az login
  az account set --subscription "<name or id>"   # only if you have several
  az account show --query "{name:name, id:id, user:user.name}"
  ```

| Action (Actions tab) | Terminal | What it does | Cost |
|---|---|---|---|
| Show live Azure prices (no sign-in) | `npm run azure:prices` | List prices for `azure/config.json`'s region from the Azure Retail Prices API | none |
| Plan Azure set-up (creates nothing) | `npm run azure:plan` | Subscription, user and resource group it would use; checks both models are offered; live prices | none |
| Set up Azure (billable) | `npm run azure:up` | Runs the plan, asks you to type `create`, creates the group, deploys `azure/main.bicep`, writes `course/.azure/env.json` | starts billing |
| Azure status and cost so far | `npm run azure:status` | What is running and the search cost since creation | none |
| Shut down Azure (delete everything) | `npm run azure:down` | Asks for the group name, deletes the group, purges the soft-deleted OpenAI account, verifies | stops billing |
| Verify cost is zero | `npm run azure:verify` | Sweeps the subscription for anything with the course tag, including soft-deleted accounts | none |

**Typed confirmations.** Set up and Shut down are marked **Destructive**. Icode opens a dialog whose confirm button stays disabled until you type the exact text: `create`, or the resource group name. **Cancel** sends nothing and changes nothing. In a terminal the same scripts ask at the prompt. Your own machine is trusted: the checks stop accidental and automated answers (piped input such as `echo create | npm run azure:up`, input that arrives before the question, a confirmation forged in tool output without the run's token). They cannot stop a program that deliberately imitates Icode, so do not let scripts or agents run these actions unattended.

**Running and cancelling.** An action keeps running if you reload or close the tab; only **Cancel action** stops it. Cancelling set-up or shutdown part-way can leave resources billing, so the banner stays until Verify passes.

**The cost banner fails closed.**

| Banner | Shown while | Clears when |
|---|---|---|
| "Course Azure resources exist" | `.azure/env.json` exists | Shut down and Verify pass |
| "Paid course Azure resources may exist" | set-up or shutdown did not finish, or a check found course resources | Verify finds nothing |
| "Cost status unknown" | a check failed (signed out, `az` missing, an Azure error), the subscription is unclear, or `course/.azure/` was deleted after set-up; the reason is in `.azure/cost-status-unknown.json` | Verify succeeds in the recorded subscription |

Do not delete `course/.azure/` while resources may exist. Set-up keeps a copy of the record outside the course folder (`~/.config/icode-workshop/senior-ai-engineer-labs-azure.json`, or `$XDG_CONFIG_HOME`; `%APPDATA%\icode-workshop\…` on Windows). While it exists, the `azure-cost-watch` sidecar (Processes tab) and every Azure action restore a "Cost status unknown" banner within seconds if `course/.azure/` is gone. Only a passing **Verify cost is zero** removes it. The record is per machine.

**Region and models.** `azure/config.json` sets the region (`swedencentral`), the chat model (`gpt-5-mini` `2025-08-07`, `GlobalStandard`), the embedding model (`text-embedding-3-small` `1`, `GlobalStandard`, 1536 dimensions) and the Blob container (`northbank-faq`). **Plan** refuses a model the region does not offer, or that retires within a week, and lists what it found. Check yourself with:

```sh
az cognitiveservices model list --location swedencentral \
  --query "[?model.name=='text-embedding-3-small'].{version:model.version, skus:join(',', model.skus[].name)}" -o table
```

Edit `region`, `version` or `sku` until **Plan** shows ✔ for both. If you change the embedding model, set `dimensions` to its vector size: the index and the embeddings must match. A quota error part-way through set-up leaves what was created running; the "may exist" banner reminds you to shut down.

**What it costs.** List prices from the public [Azure Retail Prices API](https://learn.microsoft.com/rest/api/cost-management/retail-prices/azure-retail-prices) for `swedencentral`, in USD, retrieved 2026-11-28. Run **Show live Azure prices** in the Actions tab for today's prices in your region; your agreement, currency and taxes may differ.

| Resource | Billing | List price |
|---|---|---|
| Azure AI Search, Basic, 1 search unit | every hour it exists | 0.101 USD/hour ≈ 2.42 USD/day ≈ 73.73 USD/month |
| `text-embedding-3-small` (GlobalStandard) | per token | 0.02 USD per million tokens |
| `gpt-5-mini` (GlobalStandard) | per input and output token | input 0.25, cached input 0.025, output 2.00 USD per million tokens |
| Storage account, Standard LRS | per GB-month and per operation | the course stores a few kilobytes; use the [pricing calculator](https://azure.microsoft.com/pricing/calculator/) for your region |
| Semantic ranker (free plan), key phrase and language skills (first 20 documents per indexer per day) | allowance | 0 within the allowance |

The live tests in Modules 3–6, 8 and 10 embed a few dozen short chunks, run a handful of indexers, send a few semantic queries from the free semantic plan and a few chat completions. A session that sets up, works for four hours and shuts down costs about 0.40 USD of search plus a few cents of tokens: **under 1 USD**. A forgotten service costs about 2.42 USD a day.

After set-up, the group `rg-saiel-course-<6 hex>` is tagged `course`, `owner` and `expiresAt` (the tag is a reminder; nothing deletes on expiry). Run the tests of step 3.1 again: its live test reads your service's limits.
