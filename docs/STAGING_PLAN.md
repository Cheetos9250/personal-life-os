# Isolated Staging Plan (NOT DEPLOYED)

Blocker F1: main pushes deploy to Production. Draft PR must not be merged yet.

- Provision a separate Worker personal-life-os-staging.
- Provision a separate D1 plos-db-staging and never bind production database_id.
- Use distinct staging secrets, authentication and a dedicated synthetic Notion data source.
- Only manual staging deployment and testing; disable scheduled sync in staging.
- Verify migrations 0001–0005 with synthetic legacy records.
- Test 150/1000 tasks, 429, concurrent attempts, data dropping and refresh.
- Record Cloudflare CPU time, D1 row reads/writes, failures and query count.
- Exercise D1 Time Travel restoration only against staging.
- Require explicit user approval before creating real Cloudflare resources.

Official references:
https://developers.cloudflare.com/workers/platform/limits/
https://developers.cloudflare.com/d1/platform/limits/
https://developers.cloudflare.com/d1/platform/pricing/
https://developers.cloudflare.com/d1/configuration/environments/
