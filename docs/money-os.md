# Money OS switch (Life OS side)

Money moves to its own app, **Money OS** (private repo `money-os`, plan: `docs/plan.md` there). Life OS keeps the
Telegram bot and Today, and talks to Money OS through a service binding. Code: `src/moneyos.js` · tests: `test/moneyos.test.js`.

## Off by default
Nothing changes until **all three** are set. Until then Life OS reads and writes its own money tables as before.
| What | Where |
|---|---|
| `MONEY_OS = "on"` | `[vars]` in `wrangler.toml` |
| `[[services]] binding = "MONEY", service = "money-os"` | `wrangler.toml` (only after the money-os Worker exists, or deploy fails) |
| `MONEY_SERVICE_TOKEN` | GitHub secret → `deploy.yml` puts it on the Worker (same value as in Money OS) |
| `MONEY_OS_URL` (optional) | GitHub variable: the Money OS web address, used for the "Open Money OS" link |

## Category buttons (separate from the switch)
Money OS sends "Paid …" through our bot with one button, "Change category"; it opens a button per category in the same message. Every press arrives here (this app owns the webhook), and `pressMoneyButton`
passes it to Money OS through the binding `MONEY_BUTTONS`. That binding reaches only the `telegramButtons` entrypoint of money-os, which can
only change a payment's category; it needs no token and works with `MONEY_OS` off. Money OS must be deployed first: the entrypoint has to exist.
To back out, remove the binding from `wrangler.toml` and deploy; a press then answers "Money OS isn't answering".

## What the switch does
- **Telegram bot**: notes like `lunch 65`, slips, duplicate slips, Undo, `balance 100`, `/money` → saved/read in Money OS
  (same messages as before). Notes, captures and pending items stay in Life OS; only the money row lives in Money OS.
- **Today / summary / digest / bill reminders**: money numbers and bills come from Money OS `GET /api/summary`.
  If Money OS does not answer: "Money: unavailable", the rest of Today still works.
- **Gemini Doc / MCP**: money, entries, balances and bills come from Money OS `GET /api/overview`.
- **Browser**: old money endpoints (`/api/transactions`, `/api/accounts`, `/api/bills`, `/api/slips/*`, deleting a `txn_` record)
  answer **410** with the Money OS link; the Money tab shows "Open Money OS".
- **Life OS money tables are not touched** (not read, not written, not deleted). Keep them at least one term.

## Order (ask the owner before each ⚠️)
1. Money OS deployed, data copied and checked (`docs/migration.md` in money-os: `RESULT: MATCH (100%)`)
2. ⚠️ Set `MONEY_SERVICE_TOKEN` in both repos
3. ⚠️ PR here: add the binding + `MONEY_OS = "on"`, deploy. Test in Telegram: `lunch 65`, a slip, the same slip again
   ("already saved"), Undo, `balance 100`, `/money`; Today shows the money line
4. Back out: remove `MONEY_OS = "on"` (or set it to anything else) and deploy. Money saved in Money OS meanwhile stays there.
