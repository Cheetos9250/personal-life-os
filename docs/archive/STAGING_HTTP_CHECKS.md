# Live Staging read-only HTTP checks

`.github/workflows/staging-http-benchmark.yml` probes only the exact staging Workers URL. It checks that `GET /api/health` returns 200 and unauthenticated `GET /api/today` returns 401. Each run sends 30 GET requests total, no cookies, API tokens, personal data or writes.

Elapsed HTTP timings include GitHub runner network latency, Cloudflare routing, TLS and server response. **They are not a measurement of Worker CPU time**, and are not a substitute for a Worker CPU/observability review.

If these tests fail, leave Production unchanged, inspect Staging first, and avoid using any real user data to troubleshoot.
