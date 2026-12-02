# Clips OS switch (Life OS side)

Clips move to their own app, **Clips OS** (public repo `clips-os`, plan: `docs/plan.md` there). Life OS keeps the
Telegram bot and Today, and talks to Clips OS through a service binding, the same way as Money OS (`docs/money-os.md`).
Code: `src/clipsos.js` · tests: `test/clipsos.test.js`.

## Off by default
Nothing changes until **all three** are set. Until then Life OS reads and writes its own `clips` table as before.
| What | Where |
|---|---|
| `CLIPS_OS = "on"` | `[vars]` in `wrangler.toml` |
| `[[services]] binding = "CLIPS", service = "clips-os"` | `wrangler.toml` (only after the clips-os Worker exists, or deploy fails) |
| `CLIPS_SERVICE_TOKEN` | GitHub secret → `deploy.yml` puts it on the Worker (same value as in Clips OS) |
| `CLIPS_OS_URL` (optional) | GitHub variable: the Clips OS web address, used for the "Open Clips OS" link |

## What the switch does
- **Telegram bot**: a message with a YouTube / TikTok / Instagram / Facebook link is saved in Clips OS (the other words
  become the note) and the bot answers with the title and summary. Other messages go to the normal note pipeline.
- **Today / summary / digest**: unwatched, saved and watched counts come from Clips OS `GET /api/summary`.
  If Clips OS does not answer: "Clips: unavailable", the rest of Today still works.
- **Gemini Doc / MCP**: the clip list comes from Clips OS `GET /api/export` (same columns), so Gemini still reads one Doc.
- **Browser**: `/api/clips` answers **410** with the Clips OS link; the Clips tab shows "Open Clips OS".
  Android "Share → Life OS" still opens the Clips tab; use Share → Clips OS instead.
- **Life OS `clips` table is not touched** (not read, not written, not deleted). Keep it at least one term.

## Order (ask the owner before each ⚠️)
1. ⚠️ Clips OS deployed (clips-os Actions → Deploy), Cloudflare Access on, data copied and checked (plan step 5)
2. ⚠️ Set `CLIPS_SERVICE_TOKEN` in both repos (+ optional `CLIPS_OS_URL` variable here)
3. ⚠️ PR here: add the binding + `CLIPS_OS = "on"`, deploy. Test: send a YouTube link to the bot, send it again
   ("Already in Clips"), Today shows the clips count, Gemini Doc lists the clips
4. Back out: remove `CLIPS_OS = "on"` and deploy. Clips saved in Clips OS meanwhile stay there.
