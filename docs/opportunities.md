# Opportunity tracker (Chances)

Finds scholarships (Thailand + abroad, bachelor, free grants, accounting or related), deals and other chances, lists them with deadlines and status, and sends Telegram messages. Read-only toward the outside world.

**How it runs** (`src/opps.js`, called from the existing `*/15` cron, no new trigger):
1. From 07:00 Bangkok, once a day (`notify_log` key `oppscan:<day>`), it reads the public RSS feeds in `DEFAULT_FEEDS` (Google News searches, Thai + English). If every feed is down the key is released and the next tick retries.
2. Each item is filtered (`scoreItem`): scholarship = mentions a scholarship, not a loan (กยศ/กู้ยืม), not master/PhD-only; score +3 full grant (ทุนเต็มจำนวน/ให้เปล่า/fully funded), +3 accounting/finance/business, +2 bachelor, +1 Thai, +1 international; kept at score ≥ 3. Old news (45 days for scholarships, 14 for deals) and items whose deadline already passed are dropped.
3. The deadline is read from the text (Thai incl. Buddhist year, English). Not found = "No deadline found"; edit it by hand in the list.
4. Dedupe: cleaned link and normalised title are both unique per user, so the same story from two outlets is stored once, and items you skipped never come back.
5. One Telegram digest per day of new items (top 8 by score), then each item is marked announced. Items you mark **Interested** get a reminder 7, 3, 1 days and on the day of the deadline (once per stage).

Official sources (Thailand + abroad), per-source on/off and manual links: see `docs/opportunities-sources-th.md`.

**Add sources** without code: set `OPP_FEEDS` to a JSON list, e.g. `[{"kind":"scholarship","label":"MEXT","url":"https://…/rss"}]` (https only, max 10). Edit the filter words in `RE` in `src/opps.js`.

**Where:** sidebar **Chances** (and Settings & data → Chances). Scan now, filter Open / Interested / Applied / Skipped, add one by hand, edit deadline. API: `GET/POST /api/opps`, `POST /api/opps/scan`, `PATCH /api/opps/:id`. Table `opportunities` (migration 0017, additive) is included in Download all data.

**Limits to know:** news feeds are noisy and deadlines are guessed from headlines, so open the link before applying. Feeds could not be fetched from the build sandbox; the parser is tested on sample RSS only, so check the first real scan (Scan now) after deploy.
