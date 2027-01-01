# Daily news → Telegram (without Notion, since 30 Nov 2026)

1. **Write**: a daily job (a Claude scheduled task, Gemini, or by hand) adds today's section to the Google Doc **"News Digest"**
   in the owner's personal Drive: a heading that contains the date (`2026-12-01 — ข่าววันนี้`), then one bullet per headline.
2. **Push**: the Apps Script `tools/google/news-digest-push.gs` ("Life OS - News Push", every hour) reads today's section and
   POSTs it to `/api/news-push` with `NEWS_PUSH_TOKEN` (a token that can only push news).
3. **Send**: the Worker posts the headlines and a link to the Doc once a day from 07:00, with the one bot (`TELEGRAM_BOT_TOKEN`), to the
   `news` room ([telegram-rooms.md](telegram-rooms.md)). The separate news bot (`TELEGRAM_NEWS_BOT_TOKEN`) is no longer used by the code (1 Jan 2027).

Prompt for the daily job (paste into the scheduled task that used to write Notion):
> ทุกวัน 06:00 สรุปข่าวสำคัญ 5–10 ข่าว (ธุรกิจ, เศรษฐกิจไทย/โลก, AI/เทค, บัญชี/การเงิน) เป็นภาษาไทยสั้นๆ
> เพิ่มที่ **ด้านบนสุด** ของ Google Doc "News Digest": หัวข้อ (Heading 2) `YYYY-MM-DD — ข่าววันนี้` แล้วบรรทัดละข่าวแบบ bullet
> `[หมวด] หัวข่าว — สรุป 1 บรรทัด (แหล่งข่าว)` ห้ามแก้หรือลบวันก่อนหน้า
