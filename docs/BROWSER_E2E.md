# Real browser offline/privacy regression

This CI workflow launches **real Chromium** against a local Wrangler Worker + local synthetic D1. No Cloudflare account credentials are supplied.

Tests:
1. Public-computer mode cookie (HttpOnly, Secure, session only) and Logout in actual Chromium.
2. Actual browser network offline/online events; no persistence of raw pending capture text to localStorage; replay exactly once.
3. A delayed, failing Quick Capture response arriving after Logout must never resurrect a private draft.

Classification responses for Quick Capture are mocked using Playwright network routing so these tests verify browser and queue behavior, not Workers AI model performance. The login, session cookie and logout in test 1 reach the real local Worker/D1.

Playwright v1.65.0 pinned in CI (installed only for this test job, not Production or package.json). The test job runs on the PR only and never deploys.

These checks cannot replace manual iOS Safari, Firefox, real Staging CPU, Service Worker/PWA, or Cloudflare D1 Time Travel restoration testing.

Ref: https://playwright.dev/docs/api/class-browsercontext
