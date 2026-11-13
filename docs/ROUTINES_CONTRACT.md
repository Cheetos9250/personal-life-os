# Routine log contract — proposal (not wired to production)

This branch adds a pure, side-effect-free validator for user-confirmed routines. It does **not** create tables, API endpoints, scheduled tasks, or mark any routine done.

## Draft fields
- `activity`: non-empty name, max 160 characters
- `status`: `planned` or `done`
- `planned_at`: optional explicit ISO timestamp with timezone
- `completed_at`: required for `done`, forbidden for `planned`
- `confirmed_by`: literal `user` for `done`; never accept AI-inferred completion
- `notes`: optional, max 2000 characters
- `source`: `manual`, `capture`, or `import`

## Future persistence (not implemented)
Use owner-scoped routine records with stable IDs, idempotency, created/updated timestamps, and soft deletion. Record corrections in the existing audit log, preserving the original and updated status/times. Require authentication and explicit confirmation before status transitions. Never infer completion from a calendar plan or imported data. Test against disposable D1 only and obtain separate authorization before live migrations.

## Scope
Unit tests verify pure validation, impossible timestamps, and that plans cannot become done implicitly. No Cloudflare or Notion access is required.
