# Staging backup / Time Travel verification

This workflow performs **read-only Cloudflare API GET calls** and verifies:
- Cloudflare's database inventory contains exactly one `plos-db` and one `plos-db-staging`, with different UUIDs.
- The Staging D1 database itself identifies as `plos-db-staging` and uses Time Travel-capable D1 storage (`version: production` refers to Cloudflare's storage backend, NOT Personal Life OS Production).
- The Staging database reports a current Time Travel bookmark.

No raw bookmark is printed to logs, and no SQL data or private task/expense records are returned. It does not create a SQL export or perform a restore. Cloudflare Time Travel retains recovery history automatically and restoring a database is destructive, so a real recovery drill must use a separate expendable database or receive explicit authorization. The workflow runs when its own workflow/script changes, and can later be invoked manually from GitHub Actions. No Production deployment takes place.

Official docs: https://developers.cloudflare.com/d1/reference/time-travel/

**Still required:** an isolated *destructive* restore rehearsal on a disposable copy and realistic CPU measurements on the Staging Worker. This audit alone does not prove a restore.
