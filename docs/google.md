# Google Calendar and Gmail in Life OS (no Google Cloud, no OAuth)

A small Apps Script in **your own Google account** pushes two things to Life OS every 15 minutes:
- your calendar events for the next 7 days (private events are sent as "Busy", declined ones are skipped)
- the **sender and subject** of unread important mail (`is:important is:unread`, last 3 days, no promotions/social).
  Mail bodies are never read or sent.

Life OS shows them on **Today** ("Calendar and mail"), adds them to the morning/evening digests, and Telegram
reminds you about 45 minutes before a timed event. Life OS never writes to Google.

## Setup
1. Make a long random token (40+ letters/digits, e.g. in Bitwarden).
2. GitHub secret `GOOGLE_SYNC_TOKEN` = that token (Settings > Secrets > Actions). Run **Test and Deploy** with `deploy_production`.
3. Open https://script.google.com, New project, paste `tools/google/life-os-google-sync.gs`.
4. Project settings > Script properties > add `SYNC_TOKEN` = the same token (it stays in your Google account).
5. Run `install` once. Google asks to allow Calendar and Gmail: allow.
6. Open Life OS > Today. The "Calendar and mail" card appears after the first push.

## Change what is sent
- No mail at all: set `MAIL_QUERY = ""`. Different mail: edit the Gmail search in `MAIL_QUERY`.
- Fewer/more days: `DAYS_AHEAD`.

## Check
```bash
curl -X POST https://personal-life-os.kasidit09022550.workers.dev/api/google-sync \
  -H "Authorization: Bearer $GOOGLE_SYNC_TOKEN" -H "content-type: application/json" \
  -d '{"events":[],"mail":[]}'   # {"ok":true,"events":0,"mail":0}
```
Errors: `401` wrong token, `503` secret not deployed yet. If the token leaks: change the GitHub secret, deploy, update the Script property.

## Privacy note
Event titles and mail subjects are stored in Life OS (one row, replaced on every push) and are included in the facts given to the AI that writes the digests, like the rest of your data.
