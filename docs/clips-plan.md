# แผนแยกคลังคลิปออกจาก Life OS (ร่าง 30 พ.ย. 2026 · ยังไม่ได้ลงมือ)

> ตัดสินใจแล้ว (HANDOFF 29 พ.ย.): คลังคลิปเป็นแอปของตัวเอง · ทำหลัง Money OS · ย้ายแบบ copy + ตรวจ ไม่ลบข้อมูลเดิม
> แบบเดียวกับ Money OS (`docs/money-os-plan.md`, repo `money-os`) — ใช้โครงเดิมได้เกือบทั้งหมด. สถานะรวม: `STATUS.md` ใน `second-brain`

## 1. ของที่ย้าย
| ของ | ที่อยู่ตอนนี้ | หมายเหตุ |
|---|---|---|
| ตาราง `clips` | migration `0010_clips.sql` | ตารางเดียว ไม่มีความสัมพันธ์กับตารางอื่น → ย้ายง่ายกว่าเงิน |
| API `/api/clips` | `src/clips.js` (197 บรรทัด) | เพิ่ม/ดึงชื่อ+ภาพปกจากลิงก์, สรุปด้วย AI, ดูแล้ว/ยังไม่ดู, ค้นหา, ลบ |
| AI สรุป | Workers AI หรือ Gemini (`GEMINI_API_KEY` ดู YouTube ได้เอง) | secret ต้องตั้งใหม่ใน Worker ใหม่ (ผู้ใช้ตั้งเอง) |
| หน้าเว็บ | `public/clips.js` (75 บรรทัด) + ส่วนใน `index.html` | ทำเป็นแอปแยก มีไอคอนของตัวเอง |
| `parseObject` | `src/clips.js` แต่ `src/slip.js` ใช้ด้วย | ย้ายไป helper กลางก่อน (Money OS copy ไปแล้ว) |

## 2. สิ่งที่ Life OS ยังต้องรู้ (อ่านอย่างเดียวผ่าน service binding)
- **Today / สรุปสัปดาห์** (`src/life.js`): จำนวนคลิปยังไม่ดู, บันทึกใหม่/ดูแล้วในสัปดาห์ → Clips OS เปิด `/api/summary` คืนแค่ 3 ตัวเลขนี้
- **Digest** (`src/digest.js` `unwatched_clips`) และ **Gemini Doc/MCP** (`src/gemini.js` `get_clips`, ส่วน "Saved clips") → อ่านจาก Clips OS แทน หรือ Clips OS เขียนส่วนคลิปลง Gemini Doc เอง (เลือกตอนทำ)
- **Export** (`/api/export`) → Clips OS มี export ของตัวเอง
- Telegram ยังไม่มีคำสั่งเกี่ยวกับคลิป → ไม่ต้องแก้บอท (ถ้าอยากส่งลิงก์ในบอทให้เก็บเป็นคลิป เพิ่มทีหลังได้แบบเดียวกับเงิน)

## 3. ขั้นตอน (ทีละ PR · ถามผู้ใช้ก่อนขั้นที่แตะของจริง)
1. สร้าง repo (ผู้ใช้สร้างเอง ว่าง) + Worker + D1 + migration ตาราง `clips` (คอลัมน์เหมือนเดิม มีเทสต์ตรวจ) + ล็อกอิน Cloudflare Access (copy จาก Money OS)
2. ย้ายโค้ด `src/clips.js` + เทสต์ + `/api/summary` + export + service token ให้ Life OS
3. หน้าเว็บ + ไอคอน iPad (รายการ, ค้นหา, กรองหัวข้อ, ยังไม่ดู/ดูแล้ว, เพิ่มลิงก์, Share Sheet ผ่าน iOS Shortcut)
4. ⚠️ ถามก่อน: deploy + ตั้ง secret (`GEMINI_API_KEY` ถ้าใช้)
5. ⚠️ ถามก่อน: copy ตาราง `clips` → ตรวจจำนวนแถว + จำนวนต่อสถานะ/หัวข้อ ให้ตรง 100%
6. Life OS: Today/Digest/Gemini อ่านจาก Clips OS; ถ้า Clips OS ล่ม แสดง "คลิป: อ่านไม่ได้" ไม่ทำให้ Today พัง
7. ปิดหน้าคลิปใน Life OS (ซ่อนเมนู + API ตอบ 410 พร้อมลิงก์). **ตารางเดิมไม่ลบ**
8. อัปเดต README / HANDOFF / `STATUS.md`

ย้อนกลับได้ทุกขั้นจนถึงข้อ 7 (ข้อมูลเดิมยังอยู่ใน Life OS)

## 4. ความเสี่ยง
- **คลิปซ้ำ/หายช่วงย้าย** → หยุดเพิ่มคลิประหว่าง copy, unique `(user_email,url)` คงไว้, ตรวจจำนวนก่อนปิดของเดิม
- **AI สรุปค้าง (`ai_status='pending'`)** → หลังย้ายให้ Clips OS สรุปซ้ำเฉพาะแถวที่ค้าง
- **ภาพปก (`thumbnail_url`) เป็นลิงก์ภายนอก** หมดอายุได้ (IG/FB) → ไม่ใช่ปัญหาใหม่ ไม่ต้องย้ายไฟล์
- **เทสต์เดิม** ที่แตะคลิป (`test/v1-finance-clips.test.js`, `test/gemini.test.js`, summary ใน `test/life.test.js`) ต้องย้าย/แก้ตาม

## 5. ผู้ใช้ตอบแล้ว (30 พ.ย. 2026)
1. repo `clips-os` แบบ **public** (โค้ดไม่มีข้อมูลส่วนตัว ข้อมูลอยู่ใน D1; ได้ Actions ฟรี) — ห้ามใส่ URL คลิป/ข้อมูลจริงในเทสต์หรือเอกสาร
2. **แยกเป็นแอป** มีหน้าเว็บ + ไอคอน iPad ของตัวเอง (Life OS ต้องเล็กลง)
3. **ส่งลิงก์ในบอท Telegram แล้วเก็บเป็นคลิป** (บอทเดิมส่งต่อผ่าน service binding แบบเดียวกับเงิน)
4. Gemini Doc: **Life OS ดึงรายการคลิปจาก Clips OS ไปรวมใน Doc เดิม** (Gemini อ่านไฟล์เดียว)
