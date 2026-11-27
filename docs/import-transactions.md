# Import past transactions

Money → **Import past transactions (CSV / Excel)**. Gives the month-over-month comparison some history.

- **Files:** `.csv` / `.tsv` (UTF-8 or Windows-874) and `.xlsx` (first sheet). Old `.xls`: save as `.xlsx` or `.csv`.
- **Read in the browser** (`public/import-parse.js`, no library, no third party). Only the rows you confirm go to your own Life OS (`POST /api/transactions/import`).
- **Columns:** auto-detected from Thai or English headers (วันที่, รายการ, ถอนเงิน, ฝากเงิน, จำนวนเงิน, Date, Description, Withdrawal, Deposit, Amount, Debit, Credit, Type). Lines above the header (account info) are skipped. If detection fails, pick the columns by hand.
  Supported layouts: one signed amount, separate withdrawal/deposit columns, or amount + type (DR/CR, ฝาก/ถอน).
- **Dates:** `yyyy-mm-dd`, `dd/mm/yyyy`, Buddhist era (2569), Thai digits, `5 พ.ย. 2569`, `5 Nov 2026`, Excel serials. Day-first unless the data proves month-first. Two-digit years: 00–49 = 20yy, 50–99 = Buddhist 25yy.
- **Categories:** past choice for the same text first, then keyword guess (Thai + English), always in your own category list, else Other. Change any row; the same text in other rows follows.
- **Duplicates:** same day + direction + amount as a saved row. Counted, so two real purchases of the same amount on one day survive. Re-importing the same file adds nothing, also after a failed run. Duplicates are unticked in the preview; tick one to force it.
- **Dry run:** the preview is a dry run (`dry_run` is true unless explicitly `false`). Nothing is saved until **Import**.
- **Privacy:** amounts and descriptions are not logged. The activity log keeps counts and the month range only. Imported rows have `created_by = 'import'`.
- **Limits:** 2,000 rows per request (the page splits larger files by day, up to 10,000 rows), amounts under 10,000,000 THB.
- Own-account transfers in a statement count as income and expense. Untick them in the preview.
- Bank layouts were built from the typical Thai/English column names. Not yet checked against real KBank, SCB or Krungthai files. If one is not detected, use the column pickers and tell us the header names.
