# AUTH-01: Revocable sessions and public computer mode (not deployed)

- New migration `0008_app_sessions.sql`: passphrase sessions are persisted in D1, signed cookies include a random ID, and each authenticated API request checks that the session is active and not expired/revoked.
- Default Public computer mode: 2-hour signed session expiry, session cookie without Max-Age. Browser session restore may restore a session cookie, so this is not proof of removal at browser-close.
- Personal device mode: explicit opt-in, 30-day cookie; still server-revocable.
- POST /api/logout revokes the current session; POST /api/logout-all revokes all sessions registered under the passphrase owner.
- Failed D1 access is fail-closed for passphrase auth, login and logout.
- Existing 30-day stateless cookies lack registered IDs and are rejected (forced re-login).
- This Auth feature is separate from PR #1 (Notion) and PR #2 (Offline Capture); an integration branch must resolve their common client changes before any release.
- Do not merge or deploy without explicit owner permission, isolated staging D1 migration test and browser UAT. Production main currently auto-deploys.
- Cloudflare Access JWT sessions are a separate authentication path and are unchanged.
