# Gemini can read Life OS (read-only)

Same pattern as Study OS. Gemini never gets a key that can change anything.

| What | Where | For |
|---|---|---|
| `GET /gemini/summary` | Life OS Worker | Markdown overview: money this month + 6 months, balances, schedule, tasks, clips with AI summaries, ideas, last 7 days, habits, goals, journal, skincare (no photos) |
| `GET /gemini/export` | Life OS Worker | Every table as rows (Summary, Transactions, Clips, Tasks, Events, Balances, Ideas) |
| `GET /gemini/code` | Life OS Worker | The app's source code, bundled at each deploy by `scripts/build-gemini-code.mjs` (the repo is private) |
| `POST /gemini/mcp` or `/gemini/mcp/<token>` | Life OS Worker | MCP server (Streamable HTTP, JSON): `get_overview`, `get_transactions`, `get_clips`, `get_life`, `get_plan` (inbox, projects, board, bills, check-ins), `get_tasks` |
| `tools/gemini/life-os-doc.gs` | Your Google account | Apps Script that keeps the Doc **Life OS live**, the Sheet **Life OS data** and the **Life OS code – …** Docs in the Drive folder **Life OS for Gemini** |

All four endpoints need the secret `GEMINI_READ_TOKEN`, sent as `Authorization: Bearer <token>` or in the MCP path. Without it they answer 503 (not set up) or 401. They only read.

**MCP URL-token compatibility is deprecated.** The MCP URL token remains enabled by default; after clients use the Authorization header, set the Worker variable `GEMINI_ALLOW_LEGACY_TOKEN_PATH=off` to disable it. Wrong-token attempts are limited per IP.

**Private sections are off by default.** Journal, daily check-ins (sleep, mood), skincare and account balances are left out of the summary, the export and every MCP tool, so a leaked token cannot reveal them. To share them with Gemini anyway, set the Worker variable `GEMINI_SHARE_PRIVATE=on` (GitHub repository variable, then redeploy). The Apps Script wipes those tabs in the Sheet when they stop coming.

## Setup (owner, once)

1. Make a random token of 40+ letters and digits, e.g. with a password manager. Keep it private and never paste it into a chat.
2. In GitHub, go to repo **Settings → Secrets and variables → Actions → New repository secret**. Name it `GEMINI_READ_TOKEN` and paste the token.
3. Go to **Actions → Test and Deploy → Run workflow** on `main` and tick `deploy_production`. The smoke test checks that `/gemini/summary` refuses requests without the token and works with it.
4. Go to script.google.com and make a **New project**. Paste `tools/gemini/life-os-doc.gs` and save.
5. In the script's **Project Settings → Script properties**, add `LIFE_OS_TOKEN` and set it to the same token.
6. Run **setup** and allow the permissions it asks for. Then run **setupCode**.
7. In Gemini, ask: "@Google Drive read my Life OS live doc, where did my money go this month?" or "@Google Drive read Life OS code – index, then explain src/clips.js".

The Doc and the Sheet refresh every 15 minutes. The code Docs refresh daily at 04:00 Bangkok, only after a deploy changed the code.

To stop, run **stop** and **stopCode**. To revoke access, change `GEMINI_READ_TOKEN` and redeploy.

## Clip summaries by Gemini (optional)

Add a second secret, `GEMINI_API_KEY` (from Google AI Studio), and redeploy. YouTube clips are then summarised by Gemini, which watches the video itself, instead of from the title and caption only. Other platforms, or any Gemini error, fall back to the usual summary. `GEMINI_MODEL` (default `gemini-2.5-flash`) can be set as a Worker variable.

## MCP (Gemini CLI or other MCP clients)

Server URL: `https://personal-life-os.<your-subdomain>.workers.dev/gemini/mcp/<token>`

The Gemini app can only add custom MCP apps on US accounts in English, so in Thailand use the Drive Docs above. Treat the URL like a password: anyone who has it can read your data, but cannot change it.
