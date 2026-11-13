# Cross-browser smoke: desktop WebKit approximation for iPad

Run the same Playwright E2E against:
1. **Chromium** (Chrome/Edge engine).
2. **Playwright WebKit** on Ubuntu (Safari-family engine).

Both tests use locally booted Wrangler with disposable synthetic D1; **no Cloudflare Production/Staging data, real banks, Notion or real user login**. Both run public-device session cookie checks, offline Quick Capture + reconnect, logout race, installed Service Worker and private API non-caching, owner-confirmed account balance snapshot and deletion.

**WebKit on Linux is NOT Safari on iPad.** It helps catch engine-specific browser/DOM compatibility regressions, but final manual iPadOS Safari UAT remains necessary for true PWA installation, background tab suspension, storage and cookie lifetime behavior.

This PR does not deploy any app or update real D1. Logs may include synthetic payloads only.
