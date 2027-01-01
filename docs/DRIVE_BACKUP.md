# Weekly backup to Google Drive, and how to restore it

Every Sunday around 03:00 an Apps Script in the owner's Google account saves one JSON file in the Drive folder **"Life OS backups"** and keeps the newest 8. Older ones go to the Drive trash for 30 days.

**In the file:** all Life OS data: tasks, events, notes, ideas, captures, habits, journal, goals, skincare with photos, projects, bills, check-ins, settings, activity log, and the old money entries kept in Life OS.

**Not in the file:**
- **Money OS, Study OS and Clips OS.** They have their own databases. Money entries saved in Money OS are **not** backed up here.
- Photos you deleted, sign-ins, the Telegram link, and copies that fill themselves again (calendar, mail, Study OS feed, AI summaries). The list is `NOT_BACKED_UP` in `src/backup.js`.

The file is **not encrypted**. Anyone who can open your Google Drive can read it, so do not share the folder. For an encrypted copy, see [D1_BACKUP.md](D1_BACKUP.md).

## Turn it on
One new secret, **`BACKUP_TOKEN`**, goes in two places with the same value. It opens only the backup: it reads all Life OS data and adds one line to the activity log each time.

1. Make the token: 40+ random letters and digits from a password manager, or run this on your own computer:
   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   Do not reuse another token and do not paste it in a chat.
2. GitHub → this repo → Settings → Secrets and variables → Actions → New repository secret → name `BACKUP_TOKEN`.
3. Actions → **Test and Deploy** → Run workflow with `deploy_production` ticked.
4. https://script.google.com → **New project** (not the calendar or news one) → name it "Life OS - Backup" → paste `tools/google/life-os-backup.gs` → Save.
5. Project Settings → Script properties: `BACKUP_TOKEN` = the same token, `LIFE_OS_URL` = `https://personal-life-os.<your-subdomain>.workers.dev`.
6. Choose `setup` → Run → allow access. It makes the first backup at once: check that the file is in the folder.

If a run fails, nothing is deleted and Google emails you about the failed script. `401` = the two tokens differ, `503` = the secret is not deployed yet. If the token leaks: change it in GitHub, deploy, then change the Script property.

## Restore
Needs a computer with Node 22.13+, this repo (`npm ci`) and your Cloudflare sign-in (`npx wrangler login`). **Always load into a new, empty database first.** Nothing below touches the real one (`plos-db`).

> Changed or deleted something in the last days? Cloudflare's D1 Time Travel is quicker and newer than this file. Use the file when Time Travel is not enough or the database is gone.

1. Download the newest `life-os-backup-….json` from Drive and save it as `backup.json` in this repo's folder. Older ones are in the Drive trash.
2. Check the file. This loads it into a temporary database in memory, prints the number of rows per table and writes nothing. If it warns that tables are missing, use another file unless this one is very old:
   ```
   node scripts/restore-from-backup.mjs backup.json --check
   ```
3. Make the SQL. It also prints a query for step 7:
   ```
   node scripts/restore-from-backup.mjs backup.json restore.sql
   ```
4. Make a new database and copy the `database_id` it prints:
   ```
   npx wrangler d1 create life-os-restore
   ```
5. Create `wrangler.restore.toml` in the repo folder with that id, then add the empty tables:
   ```toml
   name = "life-os-restore"
   compatibility_date = "2026-10-01"
   [[d1_databases]]
   binding = "DB"
   database_name = "life-os-restore"
   database_id = "PASTE_THE_ID_HERE"
   migrations_dir = "migrations"
   ```
   ```
   npx wrangler d1 migrations apply life-os-restore --remote --config wrangler.restore.toml
   ```
6. Load the data:
   ```
   npx wrangler d1 execute life-os-restore --remote --config wrangler.restore.toml --file restore.sql
   ```
   It only adds rows. If a row is already there it stops with `UNIQUE constraint failed` and overwrites nothing.
7. Compare the counts with step 2, using the query from step 3:
   ```
   npx wrangler d1 execute life-os-restore --remote --config wrangler.restore.toml --command "SELECT …"
   ```
8. **Switch the app to it** (changes the live app; an AI agent must ask the owner first). The deploy finds the database by its name, `plos-db`:
   - `plos-db` is gone: do steps 4–7 again with the name `plos-db`, then run **Test and Deploy**.
   - `plos-db` still exists but is damaged: in one pull request, replace the name `plos-db` with `life-os-restore` in `wrangler.toml`, `package.json`, `.github/`, `scripts/` and `test/` (14 files; leave `plos-db-staging` alone). The tests check this name, so changing only one file stops the deploy. When `npm test` passes, merge it and run **Test and Deploy**. The damaged database stays as it was.
9. Sign in again, link the Telegram bot again, and delete `backup.json`, `restore.sql` and `wrangler.restore.toml`: they hold all your data.

## Limits
- One file can be 50 MB: about 200 skin photos at the usual 150–300 KB each. Over that the **whole** weekly backup stops, not only the photos. Google emails you, and the older files stay.
- Changes made after Sunday's run are not in the file.
- Tested with made-up data: the real script file against a local Worker, then steps 2, 3, 5 and 6 with Wrangler on a new **local** database. All 23 tables came back identical, including a 1.4 MB photo. The rename in step 8 was tried on a copy of the code: all tests pass. Not yet run against the real Google Drive and Cloudflare: do steps 1–7 once after turning it on.
