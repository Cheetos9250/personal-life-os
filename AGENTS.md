# AGENTS.md — Personal Life OS

These are repository-wide working instructions for AI coding assistants (ChatGPT, Claude, Codex, and others). Read the actual repository state before acting; chat history and old attachments are not authoritative.

## Mission and boundaries
- Continue the existing **Personal Life OS** at `Cheetos9250/personal-life-os`. Do not create a duplicate app, database, or Cloudflare Worker.
- Current priorities: Study & Learning, Personal Finance, Personal Life/Routines, then planning, dashboard and automation.
- Study OS and VocaBloom are separate learning systems. Integrate via bounded, initially read-only interfaces; do not rebuild their learning engines here.
- Keep user approval, explainability, audit trails, rollback possibilities, and public-device privacy explicit.

## Before every work session
1. Identify the actual current branch and commit. Inspect open/draft PRs, reviews, changed files, and GitHub Actions for the *exact head SHA*.
2. Read `README.md` and, when available, `PROJECT.md`, `ARCHITECTURE.md`, `PROGRESS.md`, `NEXT_STEPS.md`, `DECISIONS.md`, `CHANGELOG.md`.
3. **Important:** those root status documents are currently proposed on branch `docs/life-os-project-status` (PR #13); do not assume they are on `main` until merged. Check the current branch before choosing where to update them.
4. Inspect the affected code, tests, deployment workflows, and relevant `docs/` runbooks before making changes. Distinguish implemented-on-branch, CI-tested, merged, deployed, and runtime-verified.
5. If a source, credential, CI result, or environment is inaccessible, report it as unverified; do not invent results.

## Repository map and local verification
- `public/`: framework-free PWA and client-side privacy/session behavior.
- `src/worker.js`, `src/core/`, `src/store.js`, `src/auth.js`: Worker API, validation/permission decisions, D1 storage, and authentication.
- `src/notion.js`: bounded, read-only Notion integration; `migrations/`: D1 schema.
- `test/`: automated tests; `.github/workflows/`: CI, staging and release workflows.
- Run `npm ci` and `npm test` for relevant code changes. Local DB migrations are permitted **only** with disposable local test data (`npm run db:migrate:local`), never against live resources. Use isolated/synthetic mocks where possible.
- Browser CI (including WebKit) is not a substitute for hands-on iPad/iPhone UAT. Document what was actually executed.

## Mandatory safety rules
- **Never merge PRs or deploy to production or staging without the user's explicit approval for that operation.**
- **Never modify, delete, migrate, export, restore, or reset live D1/Notion/KV data; change credentials, GitHub secrets, Access policies, or production configuration without explicit approval.**
- Do not trigger mutating syncs or release workflows as a side effect of tests. Prefer read-only inspection, isolated tests, and dry-run validation.
- Never commit tokens, passwords, private personal/financial records, real device data, or `.dev.vars`.
- Preserve per-user authorization and idempotency; do not claim a record was saved without a verified read-back. Financial amounts use integer satang and account balance snapshots are not transaction cash flow.
- Model proposals cannot authorize privileged actions. Confirm sensitive changes and preserve auditability, session lock, offline privacy and Emergency Stop behavior.

## Safe autonomous development
- Within the requested scope, proceed through inspect → plan → implement → test → fix → document without asking permission after every substep.
- Use a focused feature/docs branch and **draft PR**. Do not push unrelated work or assume a passing check authorizes merge/deploy.
- Keep changes incremental; add regression tests when behavior changes; inspect failed checks and repair on the same branch when appropriate.
- Avoid conflicting parallel edits to the same files or duplicating work already in open PRs.

## End-of-session handoff
- Update the appropriate `PROGRESS.md` and `NEXT_STEPS.md` **where those documents actually live**, including the branch/PR, not an obsolete Project Sources copy. If the documents are absent or on a separate documentation PR, say so and prepare a precise update on the appropriate branch rather than falsely claiming `main` was updated.
- Record completed work, exact commit SHA, test commands/results, CI URL/state, outstanding risks, remaining tasks and recommended next action.
- Clearly label any result as proposed/unmerged, CI-verified, deployed, or production-verified.
- GitHub is the source of truth, but all AI tools and accounts must be granted access independently. `AGENTS.md` does not grant permissions or transfer chat memory.

## Current branch reconciliation (2026-11-13)
- Review open PRs #13–#17, #20 and combined draft candidate #19 before new work. #17 already implements the routines MVP; #18 was closed unmerged as redundant. #19 integrates #14 production smoke safety plus #15 capture, #16 Study and #17 Routines on a disposable branch; do not merge it without authorization. Never recreate the routine validator or migration without inspecting #17 first.
- Exact CI head SHAs are mutable; re-fetch before reporting green. Keep release authorization separate from passing CI.
