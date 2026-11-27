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

## Exams in Google Calendar (optional, off until you turn it on)
Google Calendar is the main place for exams (reminders on every device); Study OS and Life OS only show them.
After each push, Life OS answers with your upcoming Study OS exams (from the cached Study feed). With
`EXAMS_TO_CALENDAR = true` the script copies them into **one calendar of its own, "Study OS exams"**:
- one all-day event per exam, title `📝 <exam> (<course>)`, popups at 09:00 and 20:00 the day before;
- running again never adds duplicates (each event carries a hidden tag with the exam's key);
- a changed date moves the event; an exam removed from Study OS (or already past) loses its event;
- only tagged events in "Study OS exams" are ever changed. Your other calendars and anything you add by hand stay as they are.
- That calendar is not pushed back to Life OS, so exams do not show twice.

Turn it on (iPad, Safari, desktop site):
1. script.google.com → your Life OS project → paste the new `tools/google/life-os-google-sync.gs`, Save.
2. Choose `previewExams` → Run. The log lists the exams that would be added. Nothing is written.
3. If the list looks right, change `const EXAMS_TO_CALENDAR = false;` to `true`, Save, run `sync` once.
   Google may ask for Calendar access again (it now creates one calendar): allow.
4. Google Calendar on iPad: Settings → Calendars → turn on "Study OS exams" if it is hidden.

Turn it off: set it back to `false`. To remove everything it made, delete the "Study OS exams" calendar.

## Weekly backup to Drive (optional)
Every Sunday around 03:00 the same script saves **one JSON file with all Life OS data plus the Study OS export**
(tasks, exams, notes, grades and question progress from the read-only Gemini MCP Worker) into the Drive folder
**"Life OS + Study OS backups"**, and keeps the newest 8 (older ones go to the Drive trash, 30 days to undo).
Only files named `ecosystem-backup-…` in that folder are ever trashed.

Setup (iPad, Safari):
1. Make a new long random token (40+ letters/digits, e.g. in Bitwarden). Use a different one from `GOOGLE_SYNC_TOKEN`.
2. GitHub app or github.com → personal-life-os → Settings → Secrets and variables → Actions → New secret
   `BACKUP_TOKEN` = that token. Then Actions → **Test and Deploy** → Run workflow, tick `deploy_production`.
3. script.google.com → the Life OS project → paste the new `tools/google/life-os-google-sync.gs` → Save.
4. Project settings → Script properties → add `BACKUP_TOKEN` = the same token.
5. Choose `installBackup` → Run. Google asks for Drive access (it creates one folder): allow.
   It makes the first backup right away; check the folder in Google Drive.

The token can only read `GET /api/backup-export`. If it leaks: change the GitHub secret, deploy, update the Script property.
The file holds all your data in plain JSON inside your own Drive, like Settings → Download all data.

## Restore from a Drive backup
Needs a computer (the university PC works) with Node 22+ and this repo; wrangler asks you to sign in to Cloudflare.
1. Google Drive → folder "Life OS + Study OS backups" → download the `ecosystem-backup-….json` you want (older ones: Drive trash, 30 days).
2. `node scripts/restore-from-backup.mjs backup.json --check` → row count per table. Nothing is written.
3. `node scripts/restore-from-backup.mjs backup.json restore.sql --study study.json` → `restore.sql` (Life OS) and `study.json` (Study OS part).
4. **Safest:** first load into a NEW database to look at it: `npx wrangler d1 create plos-restore-test`, then `npx wrangler d1 execute plos-restore-test --remote --file restore.sql`.
   Real database (ask first, see the production runbook): `npx wrangler d1 execute plos-db --remote --file restore.sql`.
5. `restore.sql` only adds or overwrites rows by id (INSERT OR REPLACE). It never deletes rows that are not in the file, and running it twice is safe.
6. Delete `backup.json`, `restore.sql`, `study.json` afterwards: they are plain text with all your data.

Limits: a single row over ~100 KB (a big skin photo) can be refused by D1. The Study OS part is the read-only export (tables for reading: questions, answers, notes, tasks, grades, exams), not a file the app can load.
To bring Study OS progress back into the app use its own tools: Cloud sync (sign in on the device), or `progress-restore.html` with a JSON from **Back up now**. Study data that was never synced and not backed up on that device is not in this file.

## Check
```bash
curl -X POST https://personal-life-os.kasidit09022550.workers.dev/api/google-sync \
  -H "Authorization: Bearer $GOOGLE_SYNC_TOKEN" -H "content-type: application/json" \
  -d '{"events":[],"mail":[]}'   # {"ok":true,"events":0,"mail":0}
```
Errors: `401` wrong token, `503` secret not deployed yet. If the token leaks: change the GitHub secret, deploy, update the Script property.

## Privacy note
Event titles and mail subjects are stored in Life OS (one row, replaced on every push) and are included in the facts given to the AI that writes the digests, like the rest of your data.
