# docs/ — which file is current

Updated 1 Dec 2026. Start with the root [README.md](../README.md) and [HANDOFF.md](../HANDOFF.md).

## Repo layout
| Path | What |
| --- | --- |
| `src/` | Cloudflare Worker (API). Entry: `src/worker.js`; shared logic in `src/core/` |
| `public/` | The app people open (static PWA: `index.html`, one `.js` per view, `sw.js`) |
| `migrations/` | D1 schema, numbered, add-only |
| `test/` | `npm test` (Node test runner); `test/fixtures/` sample data |
| `scripts/` | CI and ops helpers (secret scan, backups, staging checks, Gemini code export) |
| `tools/` | Apps Script files you paste into Google (`tools/google/`, `tools/gemini/`) |
| `eval/` | Thai capture samples for `scripts/eval.mjs` |
| `docs/` | This folder; old notes in `docs/archive/` |
| `.github/workflows/` | Tests, deploy, backups, secret scan |
| `wrangler.toml` | Worker config (`wrangler.staging.preflight.toml` is used by the staging/browser tests) |
| `.dev.vars.example` | Variable names for local `npm run dev`; copy to `.dev.vars` (git-ignored) |

## Current (how things work now)
| File | About |
| --- | --- |
| [PRODUCTION_DEPLOY_RUNBOOK.md](PRODUCTION_DEPLOY_RUNBOOK.md) | Deploying to production |
| [D1_BACKUP.md](D1_BACKUP.md) | Encrypted D1 backups (manual) |
| [DRIVE_BACKUP.md](DRIVE_BACKUP.md) | Weekly backup to Google Drive and how to restore it |
| [gemini.md](gemini.md) | Gemini reads Life OS (read-only) |
| [google.md](google.md) | Google Calendar + Gmail push (Apps Script) |
| [telegram-rooms.md](telegram-rooms.md) | Which Telegram topic gets which message, and how to set the ids |
| [news.md](news.md) | Daily news → Telegram via the Google Doc "News Digest" (no Notion) |
| [shortcuts.md](shortcuts.md) | One-tap note to the Quick Inbox |
| [PWA_CACHE_SECURITY.md](PWA_CACHE_SECURITY.md), [AUTH_PUBLIC_DEVICE.md](AUTH_PUBLIC_DEVICE.md), [BROWSER_E2E.md](BROWSER_E2E.md) | Offline cache, public-device login, browser tests |
| [ACCOUNT_BALANCE_MVP.md](ACCOUNT_BALANCE_MVP.md), [FINANCE_BALANCE_CORRECTION.md](FINANCE_BALANCE_CORRECTION.md) | Account balances ("Money now") |

## Plans (in progress)
| File | About |
| --- | --- |
| [money-os-plan.md](money-os-plan.md) | Move money into Money OS (Life OS switch: PR #91) |
| [clips-plan.md](clips-plan.md) | Move clips into Clips OS (Life OS switch: PR #90) |

## Archive ([archive/](archive/), Nov 2026 records; may not match the code)
Kept for reference only. Nothing reads these files.
| File | About |
| --- | --- |
| [STAGING_PLAN.md](archive/STAGING_PLAN.md), [STAGING_DEPLOYMENT.md](archive/STAGING_DEPLOYMENT.md), [STAGING_PREVIEW_BOOTSTRAP.md](archive/STAGING_PREVIEW_BOOTSTRAP.md) | Staging setup (12-13 Nov) |
| [STAGING_HTTP_CHECKS.md](archive/STAGING_HTTP_CHECKS.md), [STAGING_CPU_ANALYTICS.md](archive/STAGING_CPU_ANALYTICS.md), [STAGING_TIME_TRAVEL.md](archive/STAGING_TIME_TRAVEL.md) | Staging checks (the manual `staging-*` workflows) |
| [PHASE1_STAGING_UAT.md](archive/PHASE1_STAGING_UAT.md), [WEBKIT_CROSS_BROWSER_UAT.md](archive/WEBKIT_CROSS_BROWSER_UAT.md) | Phase 1 acceptance tests |
| [D1_TIME_TRAVEL_DISPOSABLE.md](archive/D1_TIME_TRAVEL_DISPOSABLE.md) | Restore drill on a throwaway D1 (workflow `d1-restore-disposable.yml`) |
| [CLAUDE_REVIEW_N1.md](archive/CLAUDE_REVIEW_N1.md), [CLAUDE_REVIEW_NOTION_SYNC.md](archive/CLAUDE_REVIEW_NOTION_SYNC.md), [CLAUDE_REVIEW_OFFLINE_QUEUE.md](archive/CLAUDE_REVIEW_OFFLINE_QUEUE.md) | Early PR reviews |
| [NOTION_PERF_BASELINE.md](archive/NOTION_PERF_BASELINE.md) | Notion speed test (Notion retired 30 Nov 2026, `NOTION_RETIRED = "true"`) |
