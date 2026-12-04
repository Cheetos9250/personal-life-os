# D1 backup (encrypted, manual)

Workflow: **D1 Backup (encrypted; manual)** (`.github/workflows/d1-backup.yml`).

It exports one D1 database to SQL, checks that every table defined by `migrations/` is present and the file loads cleanly, encrypts it, and uploads only the encrypted file. It **never** deploys, migrates, restores, creates or deletes anything, and it does not replace D1 Time Travel. It exists because a Time Travel bookmark is not an independent copy (see `docs/PRODUCTION_DEPLOY_RUNBOOK.md`, section 1, step 5).

## One-time setup (owner)

1. Generate a passphrase of at least 20 characters and save it in your password manager. **If it is lost, every backup made with it is unreadable.**
2. GitHub → Settings → Secrets and variables → Actions → add secret `BACKUP_PASSPHRASE`. If you use environment-scoped secrets, add it to both the `staging` and `production` environments.
3. The workflow reuses the existing Cloudflare secrets: `STAGING_CLOUDFLARE_API_TOKEN` / `STAGING_CLOUDFLARE_ACCOUNT_ID` for staging and `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` for production. **Only the selected target's token/account ID are injected into the D1 lookup and export steps.** Missing staging credentials cannot fall back to production credentials. The backup passphrase is exposed only to validation and encryption steps, not dependency installation or artifact upload.

## Run it (works from an iPad)

1. Actions → **D1 Backup (encrypted; manual)** → Run workflow, on `main`.
2. Choose `staging` the first time. Tick the approval box.
3. When it finishes, open the run summary. It lists the target, time, commit, the SHA-256 of the encrypted file and a row count per table. No row contents appear anywhere.
4. Download the artifact (`plos-<target>-<timestamp>.sql.gpg` inside a zip) and store it somewhere durable. **Artifacts are deleted after 7 days.**

Run it against `production` immediately before any production release, and whenever you want a copy of your data.

## Check a backup

On any computer with GnuPG:

```bash
gpg --decrypt plos-staging-20261113T090000Z.sql.gpg > dump.sql      # asks for the passphrase
node scripts/d1-backup-verify.mjs dump.sql                           # table names and row counts
sqlite3 check.db < dump.sql                                          # optional: inspect locally
```

The counts must match the run summary. Delete `dump.sql` and `check.db` afterwards; they are unencrypted.

## Using a backup after a failure

This workflow does not restore. To recover, load the decrypted file into a **new** D1 database (`wrangler d1 create …`, then `wrangler d1 execute <new-db> --remote --file dump.sql`), compare it with expectations, and only then decide how to proceed. Never overwrite the production database without the explicit approval and plan required by the production runbook.

## What the workflow guarantees

- Manual dispatch on `main` only, with explicit approval; nothing runs on push, pull request or schedule.
- Stops before contacting Cloudflare if credentials are missing or the passphrase is shorter than 20 characters.
- Finds the database by exact name and refuses to continue if it does not exist exactly once. It never creates one.
- The passphrase reaches `gpg` through a file descriptor, never a command-line argument or log.
- The encrypted file is decrypted again on the runner and must match the export byte for byte.
- Plaintext files and the temporary Wrangler config are removed even if a step fails.

## Limitations

- A point-in-time export, not continuous protection. Data written after the run is not in the file.
- **Remote export temporarily blocks other database requests.** Cloudflare explicitly documents this limitation for `wrangler d1 export`. Perform staging rehearsal first, record its observed duration, and schedule production backup for a quiet period when no one is using Life OS. Do not claim zero downtime. [Cloudflare: Import and export data](https://developers.cloudflare.com/d1/best-practices/import-export-data/).
- The default (`d1`) dump format is used so the file can be imported into D1; databases with virtual tables would need a different approach (this schema has none).
- The existing production Cloudflare token has more permissions than an export needs. A dedicated token limited to D1 read would be safer when time allows.
- Anyone with read access to this repository can download the artifact, but cannot read it without the passphrase.
- Verified so far only by automated tests and a local Wrangler export. A real staging run, followed by decrypting the artifact and comparing counts, is required before relying on it.
