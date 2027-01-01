# Life OS — notes for AI agents (Claude, Codex, Gemini, Cursor …)
Read README.md and HANDOFF.md first, then `STATUS.md` in the owner's private `second-brain` repo (status of every system). Reply to the owner in short Thai; UI in English.

- Never put tokens, keys, emails, money entries, health or journal data in the repo, logs or chat. Only secret *names* (e.g. `GEMINI_READ_TOKEN`).
- **Design (owner, 1 Dec 2026), every app:** easy to use, clean, easy on the eyes, friendly. Same look as Study OS (owner, 30 Dec 2026: soft grey ground, white tiles, 8px corners, hairlines, system font, no gradients, one pink accent for the main button; light + dark). Menu at the bottom on phones, on the left from 900px. No decorations or clutter; fewer buttons; plain words. When unsure, hide rather than add.
- **Clean pages (owner, 30 Dec 2026):** add forms use class `calm` (one box until tapped); rarely used buttons sit behind `•••` (`details.more`). New forms do the same.
- The app is also served under `/life/` by the gateway (Money OS `gateway/`): keep links, assets and fetch paths in the web app relative, never starting with `/`.
- Run `npm test` before every PR. Migrations are add-only; never touch existing data.
- **Deploying** (owner, 30 Nov 2026): the agent may deploy on its own, through the repo's deploy workflow only, when ALL tests pass, the change only adds behaviour (no change to stored data formats) and it tells the owner afterwards what it deployed. **Ask the owner first** for: changing data formats, moving or deleting real data, D1 migrations on production, secrets or keys, config that points at live services, or anything that cannot be undone.
- This repo may be **public**: every push runs `scripts/secret-scan.mjs` (CI "Secret scan"). Docs use `<your-subdomain>` instead of the real Worker address. Personal data lives only in D1 and in the owner's own Google Drive (weekly backup, not encrypted: [docs/DRIVE_BACKUP.md](docs/DRIVE_BACKUP.md)); backups made by GitHub are encrypted. A new table goes into `LIFE_TABLES` or `NOT_BACKED_UP` in `src/backup.js`.
- Keep work in git (commit + push + PR): other sessions and other AI tools cannot see this chat.
