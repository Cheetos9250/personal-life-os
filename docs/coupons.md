# Collecting discount codes automatically

Life OS can add codes to **Money › Discount codes** by itself from three places you already receive them.
It never logs in to any shop, never asks for a password and never scrapes an app.

## What is and is not possible (honest limits)
- **Shopee and TikTok Shop vouchers inside their apps** (the ones behind your login, "collect voucher" buttons) are **not** reachable.
  They need your login, they are app-only, and scraping them breaks the shops' terms. Nothing here tries.
- What does work: codes **in text you already have**: promo emails, a message you paste or forward to the Telegram bot,
  and public deal pages found by the Chances scan.
- Parsing is rule-based. A code is only found after a word like `code`, `coupon`, `voucher`, `promo`, `โค้ด`, `คูปอง`, `รหัส`.
  It can miss codes written another way. Add those by hand in the app.
- The store is guessed from the sender, link or known brand names; if nothing fits it is saved as **Other** (edit it in the app).
- Expired codes are skipped. A code already in your wallet (same code, any capital letters, even one you deleted) is never added twice.
- Code values are never written to the activity log, never sent in a reminder, and never shown in the Telegram reply
  (it shows store, discount and expiry only).

## In-app vouchers without a code (Shopee / TikTok / Lazada)
A voucher you claimed inside the shop's app has nothing to copy, and Life OS cannot see it. Track it by hand so the expiry
does not slip past you:
- **Telegram**: send `shopee ส่งฟรี ลด 40 หมด 30/11` (or `/voucher …`). It reads the platform name, the discount (`ลด 40`, `10%`,
  `ส่งฟรี`, `free shipping`), the minimum spend (`ขั้นต่ำ 300`, `min 300`) and the expiry (`หมด 30/11`, `ใช้ได้ถึง 5 ธ.ค.`).
  A plain message needs a platform, a discount and an expiry (or the word `voucher`/`คูปอง`); that way "shopee 250" stays a normal note.
  `/voucher` accepts a platform plus a discount or minimum spend. **Undo** removes it.
- **App**: Money › Discount codes › Add a code › choose **In-app voucher from** and leave Code empty.
- The list shows **No code · open app** and an **Open Shopee app** button (the shop's own https page, which opens the app on iPad when it is installed).
- Reminders use the same 7 / 3 / 1 / 0-day pattern: "Shopee voucher (…) expires in 3 days. Open the Shopee app → My vouchers."
- Honest limit: nothing reads the Shopee or TikTok app, its notifications or your account. Entry is typed or forwarded text only.
  Mail parsing still looks for codes only.

## 1. Telegram (works now, nothing to set up if the bot is linked)
Paste or forward a promo message to your bot, or send `/code <text>`. It saves the code and answers with the store,
discount and expiry, plus an **Undo** button (Undo removes the row for real, so you can forward it again).
A normal note that has no code still goes to Quick Inbox as before.

## 2. Gmail promo mail (off until you turn it on)
Uses the Google script you already have (`tools/google/life-os-google-sync.gs`, see `docs/google.md`). Same token, no new secret.
1. script.google.com → your Life OS project → paste the new `tools/google/life-os-google-sync.gs`, Save.
2. Run `previewCoupons`. The log lists the sender and subject of the mails that match `COUPON_QUERY`. Nothing is sent.
3. If the list is right, change `const COUPONS_FROM_MAIL = false;` to `true`, Save, run `sync` once. Google may ask for Gmail access again: allow.
4. Change `COUPON_QUERY` if you want other shops. It is a normal Gmail search.

What leaves Google when it is on: for mail matching `COUPON_QUERY` only, the sender, subject and the **first 4,000 characters of the text**.
Life OS looks for codes and discards the text; it stores only store, code, discount, expiry and link. Each mail is read once (its id is remembered).
This is different from the calendar/mail feed, which never sends bodies, so it is **off by default**. The script only reads mail; it never sends, labels, moves or deletes.
Turn it off: set it back to `false`.

Check without Google:
```bash
curl -X POST https://personal-life-os.kasidit09022550.workers.dev/api/coupon-ingest \
  -H "Authorization: Bearer $GOOGLE_SYNC_TOKEN" -H "content-type: application/json" \
  -d '{"messages":[]}'   # {"ok":true,"scanned":0,"added":0,"skipped":0}
```
`401` wrong token, `503` Google sync secret not deployed.

## 3. Chances (needs PR #54 merged first)
`ingestFromItems(db, email, items, today)` in `src/couponfind.js` takes the deal items of a Chances scan
(`{ title, summary, url, source }`) and saves any codes found. After both PRs are merged, call it once at the end of
`scanOpportunities` with the new `deal` items. It was left out of this PR to keep it independent of #54.
RSS summaries rarely contain codes, so expect few from this route.

## Deploy notes
- Migration `0018_coupon_in_app.sql` (additive: `platform`, `discount`, `min_spend` on `coupons`). Apply it before deploying this code.
- No new secret. Both routes reuse `GOOGLE_SYNC_TOKEN` and the Telegram bot already linked.
