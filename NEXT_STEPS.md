# Next Steps

1. Review and merge project documentation PR after CI passes.
2. Confirm post-merge `main` CI through GitHub Actions and investigate missing workflow-run visibility if needed.
3. Confirm Cloudflare account, existing production D1 `plos-db`, access permissions, and environment protections without exposing secrets.
4. Create and verify an independent production D1 backup; validate a recovery path in a non-production environment.
5. Review pending migration SQL and test on isolated staging data before any production migration.
6. Obtain explicit approval for production deployment; manually dispatch the workflow only after the runbook checklist is satisfied.
7. After deployment, validate authenticated and unauthenticated smoke tests, log sanitized evidence, and update `PROGRESS.md`/`CHANGELOG.md`.

Reference: `docs/PRODUCTION_DEPLOY_RUNBOOK.md`.
