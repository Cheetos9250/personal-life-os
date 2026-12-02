# แผนแยก Money OS ออกจาก Life OS (ร่าง 30 พ.ย. 2026)

> **สถานะ 1 ธ.ค. 2026:** เริ่มแล้วใน repo private `money-os` (แผนละเอียด: `docs/plan.md` ของ repo นั้น). สวิตช์ฝั่ง Life OS = PR #91 (ปิดไว้ตั้งต้น, ยังไม่ merge). ยังไม่ได้ copy ข้อมูลเงินจริง — ต้องถามผู้ใช้ก่อน

> ตัดสินใจแล้ว (HANDOFF 29 พ.ย.): Money OS มี repo / Worker / D1 ของตัวเอง · Telegram ใช้บอทเดิม · Today ของ Life OS แสดงสรุปเงินบรรทัดเดียว · ย้ายแบบ copy + ตรวจยอด ไม่ลบข้อมูลเดิม
> สถานะรวมทุกระบบ: `STATUS.md` ใน repo `second-brain`. ห้ามใส่ยอดเงินจริง/ข้อมูลบัญชีในไฟล์นี้

## 1. ของที่ย้าย
| ตาราง Life OS (D1) | ย้ายไป Money OS | หมายเหตุ |
|---|---|---|
| `transactions` | ✅ | หัวใจ. `reference` unique (กันสลิปซ้ำ) ต้องคงไว้ |
| `balance_accounts`, `account_balance_snapshots` | ✅ | ยอดเงินที่มี ณ เวลา (ไม่ใช่รายรับรายจ่าย) |
| `bills` | ✅ | บิล/สมาชิกรายเดือน + เตือนก่อนครบกำหนด |
| หมวด (`src/core/categories.js`) | ✅ copy | ใช้ชุดเดียวกัน |
| `captures` / `capture_items` ที่เป็นเงิน | ❌ คงไว้ใน Life OS | เป็นประวัติการจด ไม่ใช่ข้อมูลเงิน |

โค้ดที่เกี่ยวกับเงินตอนนี้: `src/accounts.js`, `src/slip.js`, `src/plan.js` (bills), เงินใน `src/digest.js` / `src/gemini.js` / `src/life.js` (summary) / `src/extract.js` / `src/telegram-bot.js` (`/money`, สลิป, `balance 100`), หน้า `public/money.js`, `public/balances.js`

## 2. รูปแบบระบบใหม่
```
Telegram ──► บอทเดิม (Life OS webhook)
                 ├─ ข้อความเงิน ("lunch 65", "balance 100", สลิป, /money) ──service binding──► Money OS Worker ──► Money D1
                 └─ อย่างอื่น (งาน, inbox, /today) ──► Life OS เหมือนเดิม
Life OS Today ──service binding (อ่านอย่างเดียว)──► Money OS /api/summary  →  "ใช้วันนี้ ฿x · 7 วัน ฿y · เงินคงเหลือ ฿z"
Money OS PWA (หน้าเว็บของตัวเอง) ── รายการ, สลิป, ยอดบัญชี, บิล, หมวด, รายงาน
```
- แบบเดียวกับที่ Life OS อ่าน Study OS อยู่แล้ว (service binding) — ไม่ต้องเปิด API สาธารณะ
- ล็อกอิน: Cloudflare Access แบบเดียวกับ Life OS
- Gemini Doc: Money OS เขียนส่วนเงินเอง หรือ Life OS ดึงสรุปไปใส่ (เลือกตอนทำ)

## 3. ขั้นตอน (ทีละ PR · ถามผู้ใช้ก่อนทุกขั้นที่แตะของจริง)
1. **สร้าง repo `money-os`** (private) + Worker + D1 ว่าง + migration ตารางข้อ 1 (schema เดิม) + เทสต์. ยังไม่มีข้อมูล ยังไม่มีใครใช้
2. **ย้ายโค้ดเงิน** จาก Life OS ไป Money OS (API เดิมทุกเส้น ให้ทำงานเหมือนเดิม) + หน้าเว็บ
3. **Copy ข้อมูล** ⚠️ ถามก่อน: export ตารางจาก Life OS D1 → import เข้า Money D1. ระหว่างนี้หยุดบันทึกเงินชั่วคราว (ไม่กี่นาที)
4. **ตรวจยอด** (ต้องตรง 100% ก่อนไปต่อ): จำนวนแถวต่อตาราง, ผลรวม `amount_satang` แยก expense/income ต่อเดือน, ยอดล่าสุดต่อบัญชี, จำนวนบิล active. สคริปต์ตรวจพิมพ์แค่ "ตรง/ไม่ตรง" + ส่วนต่าง ไม่พิมพ์ยอดจริงลง log
5. **สลับบอท** ⚠️ ถามก่อน: บอทเดิมส่งข้อความเงินต่อไป Money OS. ทดสอบ `lunch 65`, สลิป, สลิปซ้ำ (ต้องขึ้น "already saved"), Undo, `balance 100`, `/money`
6. **Today บรรทัดเดียว** ใน Life OS อ่านจาก Money OS. ถ้า Money OS ล่ม แสดง "เงิน: อ่านไม่ได้" ไม่ทำให้ Today พัง
7. **ปิดหน้าเงินใน Life OS** (ซ่อนเมนู + API เงินตอบ 410 พร้อมลิงก์ Money OS). **ตาราง Life OS เดิมไม่ลบ** เก็บไว้อย่างน้อย 1 เทอม แล้วค่อยถามผู้ใช้
8. อัปเดต README / HANDOFF ทั้งสอง repo + `STATUS.md`

ย้อนกลับได้ทุกขั้นจนถึงข้อ 7: ข้อมูลเดิมยังอยู่ใน Life OS, สลับบอทกลับได้ด้วยการตั้งค่าเดียว

## 4. ความเสี่ยง
- **สลิปซ้ำ/หาย ช่วงสลับ** → หยุดบันทึกระหว่าง copy, เทียบจำนวนหลัง copy, คง unique `reference`
- **เขียนสองที่** (Life OS กับ Money OS พร้อมกัน) → หลังข้อ 5 Life OS ห้ามเขียนตารางเงิน (API ตอบ 410)
- **Export ของ Life OS** (`/api/export`) ตอนนี้รวมตารางเงิน → หลังแยก ให้ Money OS มี export ของตัวเอง
- **เทสต์เดิมของ Life OS** ที่ใช้ `/api/transactions` (เช่น `test/gemini.test.js`, `test/v1-finance-clips.test.js`) ต้องย้ายหรือแก้ตาม

## 5. ผู้ใช้ตอบแล้ว (30 พ.ย. 2026)
1. repo ชื่อ `money-os` แบบ **private** ✅ (ผู้ใช้สร้าง repo ว่างเอง แล้วให้ Claude เพิ่มเข้าเซสชัน)
2. **หน้าเว็บแยก** มีไอคอนของตัวเองบน iPad ✅
3. **บิล/สมาชิกรายเดือนย้ายไป Money OS** ✅
4. รอ GitHub Actions กลับมาทำงานก่อน deploy (ยังค้าง)
