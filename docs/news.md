# Daily news digest

About 6 short items a day (5–8, set on the News page), from free public RSS feeds, in 5 topics: economy/accounting/tax, tech & AI, education, general news, stocks & crypto.

- **When:** the existing 15-minute cron builds the digest once a day from 07:00 Bangkok and sends one Telegram message. "Get today's news" on the News page does it on demand.
- **Ranking:** topic weight × freshness (half-life 24 h) + outlet bias + how many outlets ran the story + a boost when it matches an exam within 30 days (cached Study OS feed, no extra network call). Quotas per topic follow the weights, so 👍/👎 and the sliders change the mix.
- **Learning:** 👍 raises the topic by 0.15 and the outlet by 0.2; 👎 lowers them by 0.15 / 0.3. Undo reverses it. Weights drift 5 % a day back to normal, so the feed follows what you care about now. A topic at 0 is off.
- **AI summaries (Thai, one line):** one AI call per day on titles and short snippets only; stored per item so nothing is summarised twice. AI off (toggle) or down: headline + link. A later refresh fills missing summaries.
- **Privacy:** only the picked title, link, outlet and our own summary are stored (D1 `news_items`, 60 days). Article text and snippets are never stored or logged. Learned weights and settings are in `news_prefs`.
- **Stocks & crypto:** headlines only; the summary prompt forbids predictions and advice, and the page and Telegram message carry a disclaimer.
- **Sources:** Google News topic RSS (Thai and English) plus direct feeds checked on 27 Nov 2026: Prachachat, Matichon, Khaosod, TechCrunch, Blognone, Cointelegraph. Add more with the `NEWS_FEEDS` variable (`[{"topic":"tech","label":"x","url":"https://…"}]`). Bad feeds are skipped. Google News feeds could not be checked from the build sandbox.
- **Deploy:** migration `0017_news.sql` (additive). No new secrets or cron entries.
