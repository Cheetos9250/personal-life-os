# Claude review PR #2 (P3 / P4 follow-up)

Compare this PR with main and inspect the new browser-execution tests.

- P3: expired 401 keeps tab-only pending queue; Login shows count, does NOT auto-replay, user can manually retry.
- P4: logout locks screen *before* the network request, increments response generation and reloads after successful cookie clearing. Stale Today responses are rejected.
- P2: offline logout warns that HttpOnly cookie may remain, retries when online *within the same tab*. This is not a true server revocation mechanism.
- P5: 503 while online displays a manual retry banner.
- P6/P7: clear more dashboard fields and disable text autocomplete.
- New test/browser-privacy.test.js executes actual app.js against a small simulated DOM and mocked fetch. It is NOT a full jsdom or real-browser test.
- Independent review required: stale async Finance/More loads, logout after retries, queued capture idempotency, authorization account switching, and public-computer session weakness P1.
- P1 (30-day cookie / no server revocation) remains HIGH and must be handled in a separate Authentication PR.
- No production deploy, merge or Cloudflare/Notion writes are authorized.
