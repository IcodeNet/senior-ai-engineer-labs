# Senior AI Engineer Labs · Azure AI Search for apps and agents

This course teaches one service properly: **Azure AI Search** (documented by Microsoft as *Foundry IQ (Azure AI Search)*), and how an API, a React FAQ app and an agent use it. One project runs through every module: **Northbank Support**, a governed FAQ knowledge base where only approved, in-date content may ever reach a model. Step 0.1 (What you'll build and how this course works) explains how the steps work.

## Your Microsoft Learn path

Microsoft Learn has training, labs and credentials for the skills this course teaches. Steps link to them in a **Learn alongside** box, and module recaps list more under Further reading. This page puts them in order. Times are estimates.

**How to use Learn with this course.** Learn modules use Python, C# and the Azure portal; this course's code is in the track you choose: TypeScript for every step, or C# for the steps the .NET track has. Use the Learn modules for concepts and portal practice, and this course for the code. Learn exercises create billable resources in your own subscription, so after each one, delete what it created, the same way step 3.7 (Query the live index, then shut down) does.

### The path, in order

| When | Microsoft Learn | Type | Time |
| --- | --- | --- | --- |
| With Module 3 | [Create a knowledge mining solution with Azure AI Search](https://learn.microsoft.com/en-us/training/modules/ai-knowldge-mining/) | module and exercise | about 1 hour |
| With Modules 4, 5 and 10 | [Build knowledge-enhanced AI agents with Foundry IQ](https://learn.microsoft.com/en-us/training/modules/introduction-foundry-iq/) | module and exercise | about 1 hour |
| With Modules 6–7 and A2 | [Operationalize AI responsibly with Microsoft Foundry](https://learn.microsoft.com/en-us/training/paths/operationalize-ai-responsibly/) | learning path | about 3 hours |
| With Module 8 | [Optimize generative AI model performance with Microsoft Foundry](https://learn.microsoft.com/en-us/training/modules/optimize-generative-ai-model-performance/) and [Develop a generative AI chat app with Microsoft Foundry](https://learn.microsoft.com/en-us/training/modules/foundry-sdk/) | modules and exercises | about 2 hours |
| With Module 10 and A1 | [Develop AI agents on Azure](https://learn.microsoft.com/en-us/training/paths/develop-ai-agents-azure/) | learning path | about 6 hours |
| After Module 11 | [Study guide for Exam AI-103: Developing AI Apps and Agents on Azure](https://learn.microsoft.com/en-us/credentials/certifications/resources/study-guides/ai-103), then the practice assessment it links to | certification | your own pace |

### Credentials

- **[Microsoft Certified: Azure AI Apps and Agents Developer Associate](https://learn.microsoft.com/en-us/credentials/certifications/azure-ai-apps-and-agents-developer-associate/)** (exam AI-103). This course covers its search, RAG, agent, planning and responsible AI skills. It doesn't cover the computer vision, speech, text analysis and Content Understanding skills; the learning path [Extract insights from visual data on Azure](https://learn.microsoft.com/en-us/training/paths/insight-visual-data/) is a start for the visual and Content Understanding ones.

### AI-103 skills and where this course teaches them

The skills are from the AI-103 study guide ("Skills measured as of April 16, 2026"), for the areas this course covers.

| AI-103 skill | Course steps | Microsoft Learn |
| --- | --- | --- |
| Choose a model for each task | 8.1, A3.7 | [Select, deploy, and evaluate Microsoft Foundry models](https://learn.microsoft.com/en-us/training/modules/model-catalog-evaluate/) |
| Choose a method for retrieval and indexing | 4.1, 5.4, A3.4 | [Information retrieval](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/rag/rag-information-retrieval) |
| Choose memory, tool and knowledge services for agents | 10.1–10.4 | [Memory in Microsoft Foundry Agent Service (preview)](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/what-is-memory) |
| Design infrastructure and configure deployments | 3.1, 8.1 | [Manage Azure OpenAI in Microsoft Foundry Models quota](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/quota) |
| Integrate Foundry projects with CI/CD | 7.4 | [How to run an evaluation in GitHub Action (preview)](https://learn.microsoft.com/en-us/azure/foundry/how-to/evaluation-github-action) |
| Manage quotas, rate limits and cost | 8.1, 11.1, A2.5, A3.1 | [Plan and manage costs of a Foundry IQ (Azure AI Search) service](https://learn.microsoft.com/en-us/azure/search/search-sku-manage-costs) |
| Monitor grounding quality, safety events and index health | 11.2, A2.7 | [Set up tracing in Microsoft Foundry](https://learn.microsoft.com/en-us/azure/foundry/observability/how-to/trace-agent-setup) |
| Configure security: managed identity, keyless credentials, roles | 3.1, 6.3 | [Quickstart: Connect with keyless authentication](https://learn.microsoft.com/en-us/azure/search/search-get-started-rbac) |
| Configure safety filters and guardrails | 6.4, A2.3 | [Implement generative AI guardrails in Azure AI Foundry](https://learn.microsoft.com/en-us/training/modules/moderate-content-detect-harm-azure-ai-content-safety-studio/) |
| Apply evaluators and safety evaluations | 7.3 | [Retrieval-Augmented Generation (RAG) evaluators](https://learn.microsoft.com/en-us/azure/foundry/concepts/evaluation-evaluators/rag-evaluators) |
| Auditing, approval workflows and tool-access controls | 10.2, A1.5, A2.7 | [Integrate MCP Tools with Azure AI Agents](https://learn.microsoft.com/en-us/training/modules/connect-agent-to-mcp-tools/) |
| Implement RAG in an application | 8.1–8.4 | [Optimize generative AI model performance with Microsoft Foundry](https://learn.microsoft.com/en-us/training/modules/optimize-generative-ai-model-performance/) |
| Evaluate apps for fabrication, relevance, quality and safety | 7.1–7.4 | [Evaluation in Microsoft Foundry](https://learn.microsoft.com/en-us/azure/foundry/concepts/evaluation-overview) |
| Connect an application to a Foundry project | 10.3 | [Develop a generative AI chat app with Microsoft Foundry](https://learn.microsoft.com/en-us/training/modules/foundry-sdk/) |
| Agents with retrieval, function calling and conversation memory | 10.2–10.4, A1.1–A1.3 | [Develop AI agents with Microsoft Foundry and Visual Studio Code](https://learn.microsoft.com/en-us/training/modules/develop-ai-agents-azure-vs-code/) |
| Orchestrated multi-agent solutions | Learn only | [Orchestrate a multi-agent solution using the Microsoft Agent Framework](https://learn.microsoft.com/en-us/training/modules/orchestrate-semantic-kernel-multi-agent-solution/) |
| Workflows with safeguards and approval | A1.4, A1.5 | [Integrate custom tools into your agent](https://learn.microsoft.com/en-us/training/modules/build-agent-with-custom-tools/) |
| Tune generation behaviour and model parameters | 8.1 | [Azure OpenAI reasoning models](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/reasoning) |
| Observability: tracing, token analytics, latency | A2.7, A3.2 | [Monitor agents with the Agent Monitoring Dashboard](https://learn.microsoft.com/en-us/azure/foundry/observability/how-to/how-to-monitor-agents-dashboard) |
| Ingest and index content | 3.2–3.4 | [Create a knowledge mining solution with Azure AI Search](https://learn.microsoft.com/en-us/training/modules/ai-knowldge-mining/) |
| Semantic, hybrid and vector search for grounding | 5.1–5.4 | [Vector search in Foundry IQ (Azure AI Search)](https://learn.microsoft.com/en-us/azure/search/vector-search-overview) |
| Enrichment with built-in and custom skills, and OCR in RAG ingestion | 3.5, 4.4 | [Tutorial: Skillsets](https://learn.microsoft.com/en-us/azure/search/tutorial-skillset) |
| Connect retrieval to workflows and agent tools | 10.2, 10.3 | [Agentic retrieval in Foundry IQ (Azure AI Search)](https://learn.microsoft.com/en-us/azure/search/agentic-retrieval-overview) |
