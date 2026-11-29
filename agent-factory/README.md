# Agent Factory MVP

This implementation is deterministic and report-only, **not an LLM reviewer**. It runs on every pull request and every push to `main` (`.github/workflows/agent-review.yml`), publishes `agent-review.json` as a workflow artifact and a findings table in the job summary. No write token, AI model secret, automatic code change or Azure provisioning is involved. Findings never fail the build until their precision has been measured (roadmap Wave 1).

## Rules

Changed-path rules (`src/policy.ts`):

| Rule | Trigger |
|---|---|
| `cloud-cleanup-review` | Infrastructure files under `infra/` changed |
| `agent-policy-review` | `AGENTS.md` changed — human approval required |
| `engine-pin-review` | `course/icode/engine.json` changed — the course CI job must pass on that commit |
| `teach-through-icode` | Exercise or test code added outside `course/` and `agent-factory/` — teaching belongs in the Icode course |

Course structure rules (`src/course.ts`), checked on the whole `course/` tree independently of the course's own acceptance script:

| Rule | Checks |
|---|---|
| `course-step-registration` | Every `exercises/NN` is listed in `course.json` exactly once, in ascending order, and every listed step exists |
| `course-variant-parity` | `problem/` and `solution/` contain the same files, and only the entry file differs (tests cannot be weakened in one variant) |
| `course-starter` | The starter fails on `Not implemented` stubs and is not identical to the solution |
| `course-solution` | The reference solution contains no stubs or TODOs |
| `course-test-runner` | `lab.json` uses `"testScript": "test"` with `["--run"]`, and each variant's `test` script is `vitest` |
| `course-lesson` | Lessons outside foundation modules (Lab 03, advanced A1–A3) have a title and an `## Interview question` section |
| `course-lesson-template` | Foundation lessons (steps in `course.json` modules whose id is `module-NN-…`) have a title and the sections `## Concept`, `## Theory`, `## Check questions`, `## Hands-on`, `## Recap and next`, in that order |
| `course-check-questions` | The `## Check questions` section of a foundation lesson holds 3–5 fenced `question` blocks, each valid YAML with a non-empty `prompt`, `answer` and `explanation`, optional `options` (two or more distinct strings containing the answer word for word) and optional `source: handoff`, and no other keys |
| `course-step-layout` | A step folder contains only `lab.json`, `README.md`, `problem/` and `solution/` (ignoring `node_modules`), and no dot file or folder anywhere in the step outside `node_modules` (no allowlist: no step on main needs a `.gitkeep`), so stray or hidden copies of a solution are caught |

Content rule (`src/tense.ts`), checked on `README.md`, `course/` and `docs/` (skipping `node_modules`, dot folders and lockfiles):

| Rule | Checks |
|---|---|
| `present-tense` | Course content and docs describe what exists now. A line is flagged when it names history or origins: "was Lab NN", "formerly", "renamed", "renumbered", "old labs", "predecessor", "moved from", "previously", "fixed in", "replaces the old …", "now … instead of …", "pre-redesign", or a reference to a commit or the `v0-labs` tag. Ordinary uses of "replaces" and "instead of" are not flagged. Planned work is named only as a plan |
| `folder-id-reference` | Learner-facing text (lesson READMEs, `course/README.md`, other `course/*.md` pages and the root `README.md`) names steps the way the workshop shows them: module-relative numbers with a title, such as "step 3.7, Query the live index" or "steps 6.1–6.4". A line is flagged for a folder-id reference ("step NN", "steps NN–NN", "lesson NN") or "Lab 0N". Contributor docs (`AGENTS.md`, `docs/`) may use folder ids because they map folders. Exceptions go in `FOLDER_ID_IGNORE` in `src/stepref.ts`, each with a file, the exact text and a reason; the repository self-check test keeps the course at zero findings |

## Run locally

```sh
pnpm --filter @labs/agent-factory test
echo '["course/icode/engine.json"]' > /tmp/paths.json
pnpm --filter @labs/agent-factory review /tmp/paths.json "$PWD"
```

The second argument is the repository root to review (default: the parent of `agent-factory/`).

Future waves: evidence schemas, claim auditing against commits and CI runs (AF-19), model-based reviewers with recorded identity and calibrated precision, scheduled reports and human-approved improvement PRs. See `ROADMAP.md`.
