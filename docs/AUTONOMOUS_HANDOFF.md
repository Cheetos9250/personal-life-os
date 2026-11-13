# Life OS — Autonomous Development Handoff (safe first stage)

## What is implemented
- `scripts/generate-handoff.mjs` queries GitHub's read-only API for open PRs targeting `main`, their exact head SHAs and latest pull-request CI workflow runs. A required check must match both the expected workflow file path and display name; a newer same-name lookalike cannot conceal a failed trusted workflow. PR titles, branch names and workflow labels are escaped in the generated Markdown to prevent untrusted HTML/Markdown markup from being rendered as report instructions.
- `.github/workflows/life-os-handoff.yml` can be manually dispatched and has a six-hour schedule. It uploads a Markdown artifact retained for 14 days.
- GitHub Actions schedule triggers only from the repository default branch. **While PR #13 is unmerged, this new scheduled workflow is NOT active.** It requires explicit merge approval, which is not granted here.
- The snapshot does not modify repository contents or start a coding agent. It cannot detect a ChatGPT Work quota exhaustion or seamlessly transfer a live Work session.

## Operator workflow when Work quota ends
1. Open GitHub Actions → `Life OS handoff snapshot (read-only)` → latest run → download the `life-os-handoff-<run id>` artifact. If this workflow is not yet on `main`, inspect the current PRs and GitHub Markdown directly instead.
2. Open ChatGPT normal mode, Claude, or another coding agent with repository access.
3. Ask it: "Continue Life OS development from GitHub Cheetos9250/personal-life-os. Read AGENTS.md, PROGRESS.md and NEXT_STEPS.md on the branch where they exist; inspect all open PRs and exact-head CI, avoid duplicated work, implement the next safe task on a separate branch, test, commit, open a draft PR and update handoff docs. Never merge, deploy or change production secrets/databases."
4. The next agent must re-fetch GitHub state; the artifact is a timestamped snapshot, not a source of truth.

## Optional later stage (not configured)
A genuine unattended coding agent would require an explicitly chosen provider, scoped GitHub credentials, API billing and usage limits, sandboxed execution, PR-only permissions, human approvals and cost monitoring. Do not place AI provider keys in the workflow or enable auto-merge. ChatGPT Work itself cannot be invoked or quota-detected by this workflow.

## Security
Workflow permissions are read-only: contents, actions and pull requests. No secrets other than GitHub's ephemeral read token, no remote deployment, no D1 access, no automated code pushes, no production mutations.

## Future coding agent specification
See [`AGENT_RUNNER_DESIGN.md`](AGENT_RUNNER_DESIGN.md) for the proposed sandbox, scoped GitHub App credentials, cost limits, draft-PR-only execution, human approval gates and hard stops. This design is not enabled.
