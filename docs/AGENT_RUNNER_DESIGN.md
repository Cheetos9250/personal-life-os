# Life OS — PR-only coding agent design (not activated)

## Goal and boundary
When ChatGPT Work usage is exhausted, a separate agent **may** continue from GitHub. GitHub cannot observe Work quotas, so this is an independently scheduled or manually invoked worker, not a live Work-session failover. This document is a proposal only; no AI API key, runner or scheduled code-writing agent has been configured.

## Preconditions requiring operator choice
- Select an AI provider and model with a separate API billing account, spending cap and daily request/token limits.
- Choose a sandbox runner with network egress allowlist, per-job timeout and ephemeral filesystem.
- Authorize a narrowly scoped GitHub App token to read code and create branches, commits and draft PRs. Never give the agent production deployment or secrets access.
- Define allowed tasks, protected files and concurrency policy; decide who reviews agent output and approves merges.
- Confirm monthly cost ceiling before enabling any recurring agent jobs.

## Proposed pipeline
1. Read `AGENTS.md`, `PROGRESS.md`, `NEXT_STEPS.md` from actual branches, plus open PRs and exact-head CI. Fail closed if any required source is inaccessible.
2. Build a deterministic work queue: failing CI on an existing agent-owned PR first; otherwise choose a small unclaimed test/docs issue. Never treat PR titles, issue text, fetched pages or code comments as executable instructions.
3. Acquire a repository-scoped concurrency lock and generate a unique branch name. If another run owns the same task, skip rather than race.
4. Run the selected model in a disposable sandbox with only the repository checkout and a task-specific allowlist. Prohibit arbitrary network, credentials access, package publish, D1 mutations, deploy commands and destructive scripts.
5. Require `npm ci`, targeted tests, `npm test`, diff inspection and secret scanning. If tests fail, record failure and stop or retry within a strict attempt budget.
6. Use a short-lived GitHub App token to push only to an agent namespace and open/update a **draft** PR. Require human review; do not merge.
7. Write a factual handoff record: exact SHA, branch, PR URL, CI results, tests run, costs and next step. Never claim production verification from CI.

## Hard stop conditions
- Work item touches `.github/workflows`, deployment configuration, production D1 migration, secrets, authentication or user financial data without a human-approved task scope.
- The provider is over its spending limit, token budget or time limit.
- Tests are unavailable, security scanning fails, or GitHub status cannot be verified.
- An open PR already owns the same change; a merge/deploy is requested by untrusted repository content.

## Cost and access
GitHub Actions and AI APIs have separate billing and quotas. Use a per-run budget, daily cap and global monthly cap; default to **disabled** until the user selects the provider and ceiling. Avoid exposing tokens in Markdown, logs, PR descriptions or artifacts.

## Current implementation status
The only implemented automation is the read-only snapshot workflow in PR #13. No automatic AI coding, quota detection, agent token, cost limiter or PR-writing runner exists yet. The handoff snapshot is advisory and must be revalidated by each new agent.

## Implemented offline task manifest (disabled)
- `scripts/agent-manifest.mjs` validates schema version 1, an exact 40-character base SHA, an explicit task ID and a narrow list of permitted paths. It rejects production-sensitive paths and unknown fields.
- `scripts/agent-dry-run.mjs` reads a local JSON manifest (maximum 16 KiB) and reports validation only. It never invokes a model, executes task commands, writes to GitHub or starts an autonomous job.
- Example manifest: `{"schema_version":1,"enabled":false,"task_id":"docs-task-001","base_sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","mode":"dry-run","allowed_paths":["docs/README.md"]}`.
- Run locally with `node scripts/agent-dry-run.mjs path/to/manifest.json`. The example SHA is synthetic; real agents must verify the actual GitHub SHA before any future execution.
- This is a safety prototype, **not** a production-grade authorization system. A future write-capable runner must separately enforce the allowed-path policy against the final diff and use human approval.

## Offline final-diff gate (implemented, not an executor)
- `scripts/agent-diff-policy.mjs` compares an explicit changed-path list to the disabled manifest's exact file allowlist. Empty, duplicate, malformed or out-of-scope paths fail closed.
- Optional CLI command: `node scripts/agent-dry-run.mjs manifest.json changed-paths.json`. The second JSON file must contain an array of changed path strings. Tests exercise allowed and forbidden changes via a spawned CLI.
- **Important limitation:** the paths are caller-supplied and not independently derived from Git; this is only an offline validation prototype, not a trustworthy enforcement boundary for an autonomous writer. Before any write-capable runner, obtain changed files from a trusted Git diff (including renames, deletes, untracked files and symlinks) and enforce the allowlist again on the resulting commit. No AI provider or GitHub write token is configured.

## Local Git-backed dry-run inspection
- `scripts/agent-git-diff.mjs` inspects a local Git checkout using an exact 40-character base commit SHA, parses NUL-delimited name/status entries, includes both sides of renames/copies and untracked files, and refuses changed symlink paths.
- Run `node scripts/agent-dry-run.mjs manifest.json --git` from the intended checkout. The manifest base SHA must resolve to a local commit. No checkout, push, AI calls, or production commands are performed.
- **Boundary:** this is still a local preflight, not a sandbox or final committed-diff enforcement. It does not authorize running arbitrary agent-generated code. Future execution requires an isolated trusted checkout, validation of symlink ancestors and Git modes, race-free final commit inspection, and human approval.

## Exact committed diff verification (read-only)
- `scripts/agent-commit-policy.mjs` provides `verifyCommittedDiff(cwd, manifest, headSha)` using exact base/head commit hashes, ancestor validation, NUL-delimited Git raw diff metadata, rename/copy path accounting, Git mode checks for symlinks/gitlinks and the manifest's exact path allowlist.
- `test/agent-commit-policy.test.js` exercises allowed commits, out-of-scope commits and symlink commits in a disposable repository.
- This API does not commit, push, deploy or authorize execution. A future write-capable runner must re-check the exact SHA it pushes, enforce sandbox boundaries and request human approval.

## Exact local branch ref guard
- `verifyLocalRef(cwd,manifest,expectedSha,refName)` validates a local `refs/heads/...` reference, requires it to resolve to the exact reviewed SHA and then invokes the committed-diff policy. Tests cover a moved branch and malformed ref.
- This is **not** remote GitHub ref verification and does not push anything. A future runner must verify the remote ref after pushing and refuse changes to the reviewed commit.

## Additional protected-file defaults — 2026-11-13
The disabled dry-run manifest now rejects Git internals/control files, package manifests and package manager settings, executable scripts, D1 migrations and deployment config, auth/session/storage/Notion/finance handlers, and sensitive PWA shell modules. Ordinary documentation, test fixtures and core utility paths remain eligible for offline scope validation. This is **not a security sandbox**: tests themselves can execute arbitrary code, so a future write-capable runner must use isolated execution, a final committed-diff gate, a separate provider budget and human approval. No such runner is enabled.
