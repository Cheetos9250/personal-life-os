# Study Hub MVP

## Product behavior

The Study navigation now opens a hub with links to the existing Study OS and VocaBloom, plus open study tasks already imported from Notion. There is no new quiz, vocabulary or flashcard engine. Opening a learning tool does not mark work completed or synchronize learning progress.

Verified on 2026-11-13: repository `Cheetos9250/study-os` root `index.html` identifies Study OS and links to `vocabloom/`; `vocabloom/index.html` identifies VocaBloom. Both deployed URLs returned HTTP 200. These checks establish destinations only, not their full runtime correctness. No external learning repository was changed.

- Study OS: https://cheetos9250.github.io/study-os/
- VocaBloom: https://cheetos9250.github.io/study-os/vocabloom/

Links open a separate tab with `noopener noreferrer` and no referrer, and carry no user/task/session data. Notion stays the source of truth for imported tasks and completion.

## API and data

Authenticated `GET /api/study` returns `date` (Bangkok), `tasks`, `has_more`, `limit` and `notion_sync`. It reads `external_tasks` and `sync_state` only; it never invokes Notion, schedules sync, writes data or calls a model. Mutating methods return 405. Responses use `cache-control: no-store`.

Only this user's open `source='notion'` rows qualify, with an explicit nonempty Study Type (excluding `none`/`-`) or a Life Area matching Study/Learning/Education/Academic/Study & Learning/การเรียน/การศึกษา. Task titles are not classified heuristically. Local capture tasks currently lack study metadata and are excluded. Extend the data contract explicitly before including those tasks.

Classification happens in SQL before the 100-task display limit. Tasks include future deadlines and no-deadline work, ordered by deadline then priority and ID. `has_more` is shown as a truncation notice, never a claim about the total task count. Notion task URLs are reconstructed from validated page IDs, not copied from imported URL fields. Malformed IDs produce no clickable URL.

Missing Notion configuration, never-imported/stale/error state, fresh empty results, truncation and request failure have distinct UI states. Loading/failed refresh clears previous tasks. No authenticated data is persisted in localStorage or service-worker cache. Session locks immediately clear Study DOM and invalidate pending requests; older refresh responses cannot replace newer results. Static shell cache version is bumped; its eight-asset allowlist is unchanged.

## Verification

- Seven API/SQLite cases cover ownership, explicit classification, future/undated work, bounded lists, safe links, freshness/error sanitization, authentication, no-store/read-only behavior and Bangkok day boundaries.
- Two client regression tests exercise late responses after logout and out-of-order refreshes.
- Existing browser E2E now includes Study cards, escaped titles, read-only controls, 390/820/1280px layouts, stale/error/empty states and logout cleanup in Chromium and WebKit.
- Local baseline plus new tests: 204/204. Proposed code from #14/#15/#16 also passed 224/224 in an isolated integration snapshot; source changes applied cleanly without merging any Git branch. Browser scenarios use separate insertion points to avoid a conflict with #15. Migrations remain 0001–0009; isolated migration and configuration checks passed. Final exact-head CI results are recorded in PR and canonical handoff documents.

## Release and remaining scope

Draft code only; no merge, production/staging deployment, live D1 migration, bank action, secret change, Notion mutation or external learning-site modification. Real iPad Safari UAT remains outstanding. This MVP does not claim cross-system learning-progress sync, push notifications or structured routine logging.
