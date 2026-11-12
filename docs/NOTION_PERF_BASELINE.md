# Notion performance baseline (synthetic, NOT Cloudflare CPU)

The workflow `.github/workflows/notion-cpu-profile.yml` measures CPU consumed in **Node.js 22** by decoding a JSON snapshot and running the real `mapPage` function for **150 and 1,000 fully synthetic open Notion tasks**. The payload contains no personal/Notion user records, Cloudflare secrets or D1 connections.

The result includes serialized payload size, Node CPU p50/p95 and wall-clock p50/p95 over 25 repetitions. Reported CPU excludes network requests, D1 database work, lease reconciliation and Cloudflare platform overhead. It therefore **cannot demonstrate compliance** with Cloudflare's free Worker CPU allocation.

This is a repeatable regression baseline and a data point for future optimization, *not a release gate*. Final release still requires real Cloudflare Worker CPU measurement on an isolated Worker running synthetic pages and paginated Notion mocks. Do not enable the real Notion source in Staging just to benchmark performance.
