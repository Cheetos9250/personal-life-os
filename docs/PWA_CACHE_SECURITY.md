# PWA shell-only caching hardening

Before this patch the Service Worker intercepted nearly **all GET requests outside `/api/`**, not just public application assets. If an additional same-origin HTML or JSON endpoint were added, it could be cached unintentionally.

`public/sw.js` now:
- Allows only the exact, same-origin app-shell paths listed in `SHELL` (13 as of 1 Dec 2026).
- Bypasses all `/api/*`, arbitrary private URLs, cross-origin requests, POSTs and authorization-bearing requests.
- Never caches query-dependent content, failed responses, `Cache-Control: private/no-store`, or responses carrying Set-Cookie.
- Uses a canonical `/` fallback for offline navigation with tracking query parameters.
- Only deletes old `plos-shell-*` caches at activation, preserving unrelated caches.
- Keeps raw Quick Capture drafts in per-tab memory only, not browser storage or Service Worker caches.

Automated regression suite: `test/service-worker.test.js`. Cloudflare Staging is not redeployed until the manual preview workflow is authorized.

This does not prove iOS Safari/PWA support and is not a guarantee that other browser extensions, history, or password managers cannot save user data.
