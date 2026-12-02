# Read-only real Cloudflare Worker CPU metrics

The historical Node synthetic mapping CPU benchmark does **not** measure Cloudflare Worker CPU time. This separate script reads the **official GraphQL Analytics dataset** `workersInvocationsAdaptive`, restricted to the exact deployed script `personal-life-os-staging`.

- Official tutorial: https://developers.cloudflare.com/analytics/graphql-api/tutorials/querying-workers-metrics/
- Separate secret required: `STAGING_CLOUDFLARE_ANALYTICS_TOKEN` with **Account Analytics Read**, not the existing D1 Write/Worker deployment token. Only `STAGING_CLOUDFLARE_ACCOUNT_ID` is reused.
- 24-hour historical window; no network traffic generated against the Worker and no account/transaction/Notion data or URL paths are requested.
- Reports number of returned rows, requests/errors, and the highest row-level `cpuTimeP50` and `cpuTimeP99` values as returned by Cloudflare. **The maximum of per-row P99 values is not a true overall P99.** No unverified unit conversion is used.
- Cloudflare applies adaptive sampling and caps; a 100-row response warns that metrics may be truncated.
- No successful result when the token is missing/forbidden or no data shape matches. Even with successful metrics, this is historical traffic rather than a load test with 1,000 synthetic Notion tasks.
- No changes to D1, Workers, Cloudflare config, or Production; no authentication secrets echoed in logs.

The GitHub workflow must be manual-only and not silently reuse the Staging D1 Write token for analytics.
