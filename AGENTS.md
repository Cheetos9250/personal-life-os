# Life OS — notes for AI agents (Claude, Codex, Gemini, Cursor …)
Read README.md and HANDOFF.md first, then `STATUS.md` in the owner's private `second-brain` repo (status of every system). Reply to the owner in short Thai; UI in English.

## Who, goal, limits, done (read first)

- **Who it is for:** one person, the owner, on phone and iPad.
- **Goal:** type a short note once; the app sorts it into money, appointments, tasks or ideas, and Today shows what matters.
- **Never:** put secrets or personal data in the repo, logs or chat; change or delete existing data; save something the app is unsure about without the owner confirming it; do anything the Deploying rule below says to ask about without asking.
- **Before you say a task is done:** open the app in a real browser, click through what you changed for real, and type wrong input on purpose (here: an empty note, a note with no amount or date, an impossible date, a double tap on Save). Check that the message is clear and nothing already saved is lost. Tests passing is not enough. If you could not do this, say so; never claim it works.
- **Open it:** `npx wrangler d1 migrations apply plos-db --local`, then `npx wrangler dev --local --var AUTH_MODE:dev --var DEV_EMAIL:dev@example.com --var EXTRACT_MODE:rules` and open http://localhost:8787. Use fake data only.
- **Skills** (Claude Code and Codex share one set): `design-principles` before choosing how to build, `project-goals` to define success, `empirical-research` when unsure which idea is better. Edit them only in `.agents/skills/`; `.claude/skills/` links there. This file is the only rule file; `CLAUDE.md` links to it.

## Other rules

- Never put tokens, keys, emails, money entries, health or journal data in the repo, logs or chat. Only secret *names* (e.g. `GEMINI_READ_TOKEN`).
- **Design (owner, 1 Dec 2026), every app:** easy to use, clean, easy on the eyes, friendly. Same look as Study OS (owner, 30 Dec 2026: soft grey ground, white tiles, 8px corners, hairlines, system font, no gradients, one pink accent for the main button; light + dark). Menu at the bottom on phones, on the left from 900px. No decorations or clutter; fewer buttons; plain words. When unsure, hide rather than add.
- **Clean pages (owner, 30 Dec 2026):** add forms use class `calm` (one box until tapped); rarely used buttons sit behind `•••` (`details.more`). New forms do the same.
- The app is also served under `/life/` by the gateway (Money OS `gateway/`): keep links, assets and fetch paths in the web app relative, never starting with `/`.
- Run `npm test` before every PR. Migrations are add-only; never touch existing data.
- **Deploying** (owner, 30 Nov 2026): the agent may deploy on its own, through the repo's deploy workflow only, when ALL tests pass, the change only adds behaviour (no change to stored data formats) and it tells the owner afterwards what it deployed. **Ask the owner first** for: changing data formats, moving or deleting real data, D1 migrations on production, secrets or keys, config that points at live services, or anything that cannot be undone.
- This repo may be **public**: every push runs `scripts/secret-scan.mjs` (CI "Secret scan"). Docs use `<your-subdomain>` instead of the real Worker address. Personal data lives only in D1; backups are encrypted.
- Keep work in git (commit + push + PR): other sessions and other AI tools cannot see this chat.
