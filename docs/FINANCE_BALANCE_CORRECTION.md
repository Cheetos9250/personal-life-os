# Balance is not income — correction guide

- **Balance snapshot** (ยอดเงินคงเหลือ, เงินคงเหลือ, เงินในบัญชี, balance) is an account's stock at a point in time, not a cash-flow entry. It must not be reported as income or expenses.
- This Phase 1 change deliberately **does not pretend to have account balances tracking**. Captures expressing a balance are acknowledged as *not recorded as a transaction*. The original raw message remains in the capture audit, but no new transaction or pending user-confirmable transaction is created.
- The deterministic guard applies even if Workers AI, Claude, OpenAI or rule fallback labels the balance as income, and in the pipeline used for AI re-read. Explicit income/expense entries in a multi-intent capture remain intact.
- A past, already-saved misclassification is **not** automatically rewritten or deleted. Staging contains user-entered UAT entries, and no unsanctioned database migration or deletion is performed.
- Owner can correct a specific wrong finance transaction from Finance using the **ลบ** button. The browser requires explicit confirmation, the backend requires `{confirm:true}`, the record is soft-deleted and an activity-log entry is retained. Deleting a transaction in Life OS cannot alter any banking balance.
- A future Phase 2 must introduce an explicitly modelled account/wallet balance snapshot with currency, account, timestamp, ownership, and reconciliation semantics before the app can truthfully show *cash on hand*.

Test coverage: `test/api.test.js`, `test/core.test.js`, and browser finance correction E2E. No Production data is touched by this PR.
