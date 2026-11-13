# Next steps

## Resume procedure
1. Repository: `Cheetos9250/personal-life-os`. Read PROJECT.md, PROGRESS.md, this file and the latest PR heads/CI. These root docs are on `docs/life-os-project-status` (PR #13), not main until an authorized merge.
2. Inspect PR #14 (`fix/production-smoke-auth-status`) and PR #15 (`fix/capture-money-calendar-integrity`) at their current exact SHA. Fix failures on the existing branch. Do not open duplicate fixes or append stale continuation instructions.
3. Check final PR #13 documentation CI, then refresh evidence only if source or CI changes. A documentation commit cannot contain its own future CI result; use GitHub Actions for that head.

## Prioritized backlog
| Priority | Work | Concrete next action / completion evidence |
| --- | --- | --- |
| P0 | Finish current review | Review #14 smoke-shell behavior and #15 date/money capture + correction controls; require all four current-head workflows, including Chromium/WebKit. Keep unmerged without permission. |
| P0 | Production release readiness | Authorized operator validates Cloudflare Access/environment protections, database identity, independent protected backup and isolated recovery evidence. Health-only GET and local SQLite recovery are insufficient. No live changes in this development scope. |
| P1 | Study hub | Replace Study placeholder with a hub linking the existing Study OS/VocaBloom and relevant imported tasks. Inspect their current interfaces first; avoid new flashcard/quiz engines. Use explicit source ownership and no automatic completion. |
| P1 | Personal Life/routines | Design additive routine-log schema, planned-vs-done contract and explicit completion UI. Current routine captures are notes. Build/test against synthetic local data before proposing migrations; do not migrate live D1. |
| P1 | Real-device UAT | Repeat offline/reconnect, logout during upload, correction forms and public-device/PWA behavior on iPad/iPhone against an approved isolated build. CI WebKit is a proxy. |
| P2 | Finance additions | Plan budget summaries and deduplicated slip/statement ingestion; protect cash-flow vs balance distinction. No bank actions or inferred balances. |
| P2 | Scheduling/intelligence | Expand deterministic priority scoring using deadlines, available time and user-confirmed routines. Preserve reasons, permissions, Emergency Stop and audit history. Add notifications only with a defined delivery and consent model. |
| P2 | Operational evidence | Measure real staging Worker CPU using read-only analytics with appropriate credentials; synthetic CPU/HTTP timing is not actual Worker CPU. Rehearse Time Travel only on a separate approved disposable database. |
| Maintenance | Historical PRs | Compare #2/#3 with integrated #4 before proposing closure. Do not merge superseded branches or change their state merely to tidy the list. |

## Release boundary
No merge, production deploy, live database migration/correction/deletion/restore or secrets changes are authorized. The release runbook still requires an independent backup and explicit approval. Continue safe implementation and isolated verification without repeatedly asking whether to continue.
