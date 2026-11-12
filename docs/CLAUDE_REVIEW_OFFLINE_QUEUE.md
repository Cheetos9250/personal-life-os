# PR review: Public-computer-safe offline Quick Capture

## Scope
This is an independent branch **from production main**. It does not include PR #1 Notion Sync changes.
No production deployment, merge, database migration, Cloudflare, or Notion writes.

## Threat model
The prior app stored unsent natural-language captures in `localStorage["plos-queue"]`, including raw text that could contain personal, financial, or health details. Those messages persisted across browser restarts on shared computers. Logout cleared the cookie but did not clear the DOM/chat feed or the queue.

## Change
- Use an ephemeral in-memory queue for unsent captures, never localStorage/sessionStorage/IndexedDB.
- Keep idempotency keys intact for reconnect retries.
- Limit queue to 25 items, show explicit tab-lifetime warning.
- On startup, remove the legacy persistent queue; never replay raw legacy messages silently.
- On logout or authorization loss, clear text input, feed and queue.
- On failed logout/offline, explicitly warn that the server HttpOnly session could still be valid.
- Cache the new static JS module in the PWA app shell.
- Add pure-unit tests (7).

## Reviewer checks
1. Verify no other persistence of Quick Capture raw text in app JS.
2. Check that this design trades offline durability for privacy and communicates it clearly.
3. Test reconnect under network flaps, 401/503, and duplicate idempotency key.
4. Test logout while offline. It cannot clear an HttpOnly cookie; assess whether safe fallback should be stronger.
5. Review for accidental old-session text exposure on shared computers.
6. Confirm GitHub CI and no production deploy.

## Known limitations
- Offline captures are not recovered after tab reload. This is intentional and displayed.
- A successful Logout clears the cookie but the existing server-side session architecture lacks revocation/versioning; a later Auth PR must address that.
- JavaScript in-memory data is not encrypted; use OS/browser protections.
- In-memory tab queue still temporarily holds raw text until sent or cleared.
