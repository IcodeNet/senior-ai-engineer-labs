# AGENTS.md — Repository instructions for AI coding agents

## Mission
Build **senior-ai-engineer-labs** as a production-minded, objective-driven learning and portfolio repository, taught entirely through the Icode Workshop course in `course/`. Every lab should connect theory, interview questions, working code, automated tests, evaluation and documented engineering trade-offs.

## Source of truth and memory
- This file contains **durable repository-wide rules**, not chat history or hidden agent memory.
- `README.md` defines the project mission; `course/README.md` and each lesson (`course/exercises/<NN>/README.md`) define a lab's scope and progression. Teach only through the Icode Workshop course in `course/`.
- Record architectural decisions in `docs/architecture/` as ADRs, and durable learning notes in `docs/learning-notes/`.
- Maintain progress in `docs/PROGRESS.md` once work begins: completed, in progress, next steps, blockers, decisions and evidence. Update it with substantive changes; do not claim unfinished work is done.
- Do not invent prior decisions. When instructions conflict, ask for clarification rather than silently changing scope.

## Architecture and engineering rules
- The repository contains two things: the Icode Workshop course (`course/`, a standalone npm project with the engine pinned in `course/icode/engine.json`) and the review factory (`agent-factory/`, the only pnpm workspace package). TypeScript strict mode throughout.
- Each course step is self-contained: lesson, failing starter, tests and reference solution; lab-specific logic stays inside its steps.
- Every lab must have a clear learning objective and a runnable/testable entry point; shared infrastructure is permitted.
- Prefer Vitest, deterministic fixtures, linting, typechecking, and CI checks. Add dependencies only when justified.
- Never describe a proposed directory or stub as a working implementation. State what has and has not been tested.

## Lab lifecycle
1. Explain concepts and ask interview-level questions.
2. Implement and test locally with synthetic data and mocks first.
3. Connect to external/cloud services only when the exercise requires it.
4. Measure retrieval, generation quality, latency and cost where applicable.
5. Document trade-offs, failure modes, results and learning outcomes.
6. Clean up temporary resources and verify deletion.

Each lab's documentation (`course/README.md` and its lessons) must document: objectives, prerequisites, setup, run/test/evaluate commands, expected outputs, estimated costs and pricing assumptions, free/local alternatives, provisioned resources, cleanup commands and scope, post-cleanup verification, and limitations.

## Azure cost and cleanup guardrails
- Default to **zero-cloud-cost local exercises**. Do not provision chargeable Azure resources without explicit user approval for the specific deployment.
- Before deployment, identify services, region, SKUs, free-tier eligibility, expected usage, cost drivers, and an estimated spend range. Verify current prices for the user's subscription/region; never claim a service is free without checking.
- Prefer isolated lab-specific resource groups, tagged with lab ID, owner and expiry. Never destroy a shared resource group or subscription.
- Provision with reproducible infrastructure-as-code (prefer Bicep for Azure) where appropriate. Every chargeable deployment must have a safe, documented cleanup operation and a post-deletion verification step.
- Budget alerts are notifications, **not hard spending caps**. Stopping an app does not necessarily stop Azure charges.
- Avoid automatically executing destructive cleanup without explicit confirmation of scope.

## Secrets, data and security
- Never commit credentials, API keys, tokens, connection strings or private data. Commit `.env.example` placeholders only; keep `.env` ignored.
- Prefer Microsoft Entra ID / Azure CLI authentication where supported, and least-privilege access.
- Use synthetic or publicly approved data for financial-services examples.
- Enforce document approval and access controls in backend retrieval; do not delegate enforcement to the LLM.
- Treat retrieved documents, tool outputs and user content as untrusted. Separate instructions from retrieved context and test prompt-injection cases.
- Prefer grounded, cited answers; abstain when evidence is insufficient.

## Course structure: Azure AI Search for apps and agents
Step numbers follow `docs/course-step-map.md`: the foundation Modules 0–11 use steps 01–70, in a fixed block per module (Module 0: 01–04, Module 1: 05–09, Module 2: 10–16, Module 3: 17–24, Module 4: 25–29, Module 5: 30–35, Module 6: 36–41, Module 7: 42–46, Module 8: 47–52, Module 9: 53–56, Module 10: 57–62, and Module 11: 63–66). Advanced modules A1–A3 use steps 71–94, and their recaps use 95 (A1), 96 (A2) and 97 (A3), because the advanced blocks have no spare IDs; `course.json` lists each recap last in its module. A module ends with a recap step (`"isRecap": true` in `lab.json`, no hands-on) that holds the module's Further reading. Across the foundation, cover indexing, chunking, metadata, BM25, vector and hybrid retrieval, RRF, semantic reranking, approval filters, RAG orchestration, citations, retrieval and generation evaluations, observability and compliance. Start retrieval evaluation with K=5; compare K=10 and K=20 when useful.

## Present tense only
- Course lessons, READMEs, docs, code comments, test names and UI text describe what exists now and why, as if written fresh today.
- Never mention history or origins: no "was Lab NN", "formerly", "renamed", "renumbered", "old labs", "predecessor", "replaces", "moved from", "previously", "now does X instead of Y", "fixed in", and no references to old commits or tags.
- Name planned work only as a plan ("Module 7 covers evaluation"). Never point readers at old material.
- `docs/PROGRESS.md` records current status only, not a change log. History belongs in commit messages and PR descriptions.
- The Agent Factory rule `present-tense` flags these phrases in `course/`, `docs/` and `README.md`.

## Definition of done
A lab is complete only when the documented code actually runs, tests and relevant evaluations pass, cost implications are documented, cloud resources can be safely cleaned up, and design trade-offs can be explained at senior AI engineer level.

## Agent working protocol
Before changing code, read this file, `course/README.md` and the relevant lesson. Make the smallest coherent change; run applicable tests; update documentation and progress; report files changed, commands executed, results, limitations and any remaining cloud resources. Do not silently provision, incur costs, delete resources or claim unverified success.

## Evidence-first delivery and verification (mandatory)
- **No statements without evidence.** Never claim a feature is implemented, committed, pushed, reviewed, tested, deployed, secure, or complete without a verifiable artefact (commit SHA and branch, CI run URL, test output, PR, or observed runtime response).
- Distinguish **planned**, **implemented**, **committed locally**, **present on origin**, **CI verified**, **end-to-end verified**, and **complete**. A local commit is not evidence of a remote push; CI success only proves the checks actually executed.
- Before reporting repository delivery, fetch the remote default branch and verify the expected files and commit are visible there. Report the exact repository, branch, SHA, and verification link.
- Each phase must have a version-controlled acceptance checklist and evidence for every item. Never tick a box based solely on agent assertion. If any gate fails or is unverified, status remains **in progress**.
- For every PR and weekly factory review, compare agent claims with GitHub commit/file state, CI job steps, tests, and where relevant smoke-test output. Flag unsupported claims, missing checks, stale progress documents and evidence mismatches as findings.
- Independent review must be labelled accurately: do not claim another model or reviewer ran unless its identity, invocation and output are recorded. An agent cannot self-certify its own completion.
- Verification reports should contain: claim, expected evidence, observed evidence URL or command output, verdict (verified/unverified/contradicted), timestamp, and remediation owner/action. Never expose secrets in evidence.
- Changes to these evidence rules, approval gates or completion criteria require explicit human review; the factory may propose but not silently weaken them.
