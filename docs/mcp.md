# Life OS actions for os-mcp

Only the `LIFE` service binding on `os-mcp` should target the `mcpActions` entrypoint of `personal-life-os`. It acts as the configured owner. There is no public route. The separate `/gemini/mcp` endpoint stays read-only.

## Setup

1. Configure the same secret `MCP_CONFIRM_KEY` on both Workers. Use 32–200 ASCII letters, digits, underscores or hyphens. Life OS deploy reads it from GitHub secrets. A missing or invalid key disables risky actions.
2. Create the `os-mcp` Worker with its `confirmations` entrypoint before deploying Life OS with the `MCP_CONFIRM` binding in `wrangler.toml`. A missing target breaks every deploy.
3. Link the owner's private Telegram chat and enable bot replies. Confirmation prompts include short details from the live records. A health entry shows only its kind, day and time, never its note or values. They bypass group rooms.

## Requests

POST JSON with `method` and an `args` object. Success returns `{ ok: true, data }`. Errors return `{ ok: false, error, message }` with a 4xx or 5xx status.

- Reads include `today`, `money_summary`, `list_transactions`, `list_tasks`, `get_plan`, `assignments_due`, `list_events`, `habits`, `health`, `skincare` and `search_clips`. Ranges include both dates, up to 366 days. Dates use Bangkok time. Check `truncated` for partial lists. Clip searches return up to 20 matches and transaction searches up to 100 plus the total. Photos contribute counts and days only. No mail headers are returned.
- Safe writes require an `idempotency_key` matching `^[\w.:-]{8,100}$`. The reserved prefix `mcp-confirm:` returns `400 invalid_key`. Safe writes include `add_expense`, `add_income`, `add_task`, `complete_task`, `add_inbox_note`, `log_meal`, `log_checkin`, `log_skincare`, `check_habit` and `recategorize` for 1–3 distinct entries. `log_checkin` accepts `sleep_hours` from 0 to 24 in steps of 0.5. Habit checks only tick. Meals append to the current Food Log. Importing a replacement file replaces the whole log.
- Local money results carry `ledger: "Life OS (not Money OS)"`. With the Money OS switch enabled, money methods return `409 moved_to_money_os`.

## Owner confirmation

All deletes, amount edits and category changes for 4–50 distinct entries require confirmation.

1. Call `prepare` with `{ method, args }`. Store the exact returned `args_json` string, including the `seen` map of row versions. Never reserialize it.
2. Call `ask_owner` with `{ id, method, args_json, expires_at }` using a lowercase UUID and Unix milliseconds. Life OS checks the versions and rebuilds the prompt. Category changes show every entry with its amount, date, category and the start of its description. The bot accepts Confirm or Cancel only from the owner in the linked private chat and sends `{ id, decision }` to `MCP_CONFIRM`.
3. On confirmation, `os-mcp` sends `{ method, args_json, confirmation: { id, expires_at, signature } }`. Sign the UTF-8 bytes of `["os-mcp-confirm-v1", id, method, sha256hex(args_json), String(expires_at)].join("\n")` with HMAC-SHA256. Both hashes use lowercase hex. A changed or missing row returns `409 changed`. Prepare again for a fresh decision.

## Retries

Repeated taps show the final state (`done`, `cancelled`, `failed` or `expired`). While the action runs, `retry` shows the service message (up to 200 characters) or a default alert. A retry, unavailable binding or timeout leaves both buttons in place.

The owner and key identify one `activity_log` row. Confirmed calls use `mcp-confirm:<id>`. A completed retry returns the original result with `duplicate: true`. Changing the method or arguments returns `409 key_reused`. A refusal before a write releases the claim. After a server error, retry with the same key. If you receive `409 in_progress`, check whether the record was saved before using a new key.

Run `npm test` and `node scripts/secret-scan.mjs` locally. The MCP tests use in-memory SQLite and simulated Telegram and service calls.
