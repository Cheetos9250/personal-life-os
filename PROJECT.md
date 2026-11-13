# Personal Life OS

## Latest proposed engineering checkpoint — 2026-11-13
Draft PR #19 at `98c959a0e308c91b3110474057539ceb4ec2f7d7` now includes atomic user-confirmed Inbox creation and mandatory auto-save audits, deterministic concurrency/THB tests, explicit no-deadline PWA UI, v10 public shell cache, and Phase-1 L3 approval enforcement alongside the previous capture/Study/Routines/Notion and Bangkok-time work. **282/282 Node tests and four exact-head CI workflows succeeded; deploy skipped.** These are **not merged or deployed**. See PROGRESS.md and NEXT_STEPS.md for evidence and release gates.

AI Personal Life Manager for planning, prioritization, personal finance, learning and routines. Existing repository: `Cheetos9250/personal-life-os`; default branch `main`. Continue this system rather than creating a duplicate repository, Worker or database.

## Product priorities
1. Study & Learning
2. Personal Finance
3. Personal Life & Routines
4. AI Planning & Scheduling
5. Dashboard, AI Chat & Notifications
6. Cross-domain Intelligence & Automation

## Implemented in source
- Capture → classify/normalize → validate → permission decision → save/read-back or Inbox confirmation.
- Today tasks/events, priority reasons and explicit user-driven task completion.
- THB transactions and separate, manually confirmed account balance snapshots.
- Revocable passphrase sessions, optional Cloudflare Access verification, tab-memory offline queue and static-shell-only service worker.
- Read-only Notion task integration and isolated staging/CI configuration.
- Proposed in PR #16: Study Hub linking the existing Study OS/VocaBloom and explicit study tasks from the existing Notion cache, with freshness/error states and read-only completion ownership. This is not deployed.

## Product gaps
Study is a placeholder on main until PR #16 is authorized to merge; its replacement hub is implemented and tested on that branch. My Life and Progress remain placeholders. Routine/study captures are currently stored as tagged notes, not structured logs. Planning uses deterministic scoring, not a complete personalized scheduling engine. Notification delivery and cross-domain intelligence are not complete. Integrate existing Study OS/VocaBloom rather than rebuilding their learning engines.

## Source of truth and safety
Read PROGRESS.md and NEXT_STEPS.md together with live PR/CI state. Root status docs live on PR #13 until explicitly authorized to merge. ARCHITECTURE.md explains data boundaries; DECISIONS.md records choices; CHANGELOG.md separates proposed changes from releases.

Never merge, deploy production, change production data/schema, restore databases or change secrets without explicit authorization. CI success, deployment and runtime verification are distinct. Follow docs/PRODUCTION_DEPLOY_RUNBOOK.md for any future authorized release.

## Current development status — 2026-11-13
- Open, unmerged proposals: #13 documentation, #14 deploy safety, #15 capture money/date integrity, #16 read-only Study Hub, #17 manual routine plan/completion MVP and #20 Access JWT hardening; combined validation candidate #19 incorporates #14–#17 and #20 without merging them.
- #18 was closed without merge because #17 already covers routines. None of #13–#17 is a released feature on main.
- PR #19 additionally proposes Today Notion-link allowlisting, real-date rejection and Bangkok-day completed-task filtering. Its exact-head CI passed 4/4 workflows and 246/246 Node tests at `a8e9ede`; none of these changes is on main or deployed.
- Current release blocker: explicit merge/deploy authorization, plus independently verified production D1 backup and recovery readiness.
