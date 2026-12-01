# HANDOFF.md — ส่งต่องานระหว่างบัญชี Claude

ไฟล์นี้ให้ Claude เซสชันใหม่ (บัญชีไหนก็ได้) ทำงานต่อจากเซสชันก่อนหน้าได้ทันที
ภาพรวมระบบและวิธีตั้งค่าอยู่ใน [README.md](README.md) (ไม่ซ้ำที่นี่). Gemini: [docs/gemini.md](docs/gemini.md). Deploy จริง: [docs/PRODUCTION_DEPLOY_RUNBOOK.md](docs/PRODUCTION_DEPLOY_RUNBOOK.md). ระบบคู่กัน: Study OS (repo `study-os`, มี AGENTS.md + HANDOFF.md ของตัวเอง)

## ⛔ ห้ามใส่ความลับหรือข้อมูลส่วนตัวในไฟล์นี้
บัญชี Claude สำรองเป็นบัญชีร่วมที่คนอื่นเปิดดูได้. **ห้ามเขียน** token, API key, รหัสผ่านแอป, อีเมล, ยอดเงิน/รายการเงิน, ข้อมูลสุขภาพ/สกินแคร์/บันทึกส่วนตัว หรือข้อมูลบัญชีใดๆ ลงในไฟล์นี้ แชต หรือ commit. เขียนได้แค่ "ชื่อ" ของ secret (เช่น `GEMINI_READ_TOKEN`) ไม่ใช่ค่า. ถ้าต้องใช้ค่า ให้ผู้ใช้ตั้งเองใน GitHub Secrets

## เริ่มเซสชันใหม่ — วางข้อความนี้
> อ่าน README.md กับ HANDOFF.md ใน repo นี้ แล้วทำงานต่อจากหัวข้อ "สถานะล่าสุด" ตอบเป็นไทยสั้นๆ ห้ามใส่ความลับหรือข้อมูลส่วนตัวใน repo หรือแชต

## สถานะล่าสุด (อัปเดต 28 พ.ย. 2026)
**ใช้งานได้ (merge แล้ว):** Capture/Today, การเงิน + สลิป, คลังคลิป, Habits/Journal/Goals/Skincare, Inbox/Tasks/Projects/Bills/Check-in, สรุปด้วย AI, Telegram, Google Calendar/Gmail sync, Study card จาก Study OS, Sunday review, System status, Exams → Google Calendar (ปิดไว้) — รายละเอียดใน README

**GitHub Actions นาทีฟรีหมดถึงราว 1 ธ.ค. 2026:** CI ล้มในไม่กี่วินาที ไม่ใช่โค้ดพัง. หลังรีเซ็ต: รัน CI ใหม่ → merge ตามลำดับด้านล่าง → ผู้ใช้กด Test and Deploy (deploy_production) เอง

**การแก้ความปลอดภัย (28 พ.ย.):** Gemini ไม่ได้รับ Journal/Check-in/Skincare/ยอดบัญชีอีกต่อไป เว้นแต่ตั้ง repo variable `GEMINI_SHARE_PRIVATE=on`; ล็อกอินผิดจากหลาย IP ไม่ล็อกเจ้าของออกแล้ว (5 ครั้ง/IP, เพดานรวม 200); ผูก Telegram ต้องส่งรหัส 6 หลัก; เตือนก่อนปิดแอปถ้ามีข้อความค้าง; จำกัด AI ต่อวัน (ข้อความ 80, สลิป 30)

**ผู้ใช้ตัดสินใจ (28 พ.ย.):** ปิด Notion sync (ลบ `NOTION_TASK_DATA_SOURCE` จาก wrangler.toml; โค้ดยังอยู่ เปิดคืนได้) และรวม Ideas เข้า Quick Inbox: AI บันทึกไอเดียเป็น `ibx_…` ใน `inbox_notes`; migration `0017_ideas_into_inbox.sql` คัดลอกไอเดียเก่าเข้า Inbox ครั้งเดียว ตาราง `ideas` ไม่ถูกแตะ

## ลำดับ merge PR ที่ค้าง
เลข migration ต้อง**เรียงต่อกันไม่เว้นและไม่ซ้ำ** (`scripts/check-migrations.py` ใน Staging preflight + `test/migrations-numbering.test.js`) → ตอน merge แต่ละ PR ให้เปลี่ยนชื่อไฟล์ migration เป็นเลขว่างถัดไปบน main (เนื้อหาไม่เปลี่ยน)
1. #51 Drive backup → #72 restore (retarget เป็น main หลัง #51 merge) — ทำก่อนเพื่อมี backup
2. #78 ความปลอดภัย + ปิด Notion + Ideas→Inbox (`0017_ideas_into_inbox`)
3. ไม่มี migration: #52, #53, #58 → #71, #59, #65, #67
4. สาย Chances: #54 opportunities→`0018` → #61 opp_sources→`0019` → #77 → #63 opp_organizer→`0020` → #62 → #76 social_pending→`0021`
5. สายคูปอง: #56 coupons→`0022` → #57 → #60 coupon_in_app→`0023` → #68 coupon_opportunity_link→`0024`
6. #64 news→`0025`
7. #66 budgets→`0026`, #69 bill_snapshots→`0027`, #70 savings_goals→`0028`, #73 week_health→`0029`, #74 loyalty→`0030`, #75 nutrition→`0031`
(ถ้า merge ไม่ครบหรือสลับลำดับ ก็แค่ใช้เลขว่างถัดไป)
8. PR เก่าฐานโค้ดเก่า (#13, #14, #15, #16, #17, #19, #20, #22): ล้าสมัย, #17/#19 มี `0010_routine_entries` ชนกับ `0010_clips` บน main → ควรปิด (ถามผู้ใช้ก่อน)

## เอกสาร
เอกสาร `docs/STAGING_*`, `PHASE1_STAGING_UAT.md`, `CLAUDE_REVIEW_*`, `NOTION_PERF_BASELINE.md` เป็นของ staging/การทดลองที่ยังไม่ได้ใช้ ไม่ต้องอ่านถ้าไม่ได้ทำ staging. ที่ใช้จริง: README, `docs/PRODUCTION_DEPLOY_RUNBOOK.md`, `docs/gemini.md`, `docs/google.md`, `docs/shortcuts.md`, `docs/D1_BACKUP.md`

## ปัญหาที่รู้แล้ว
- AI อ่านวิดีโอไม่ได้ สรุปจากชื่อ/แคปชัน (IG/Facebook มักบล็อก)
- ยังไม่ได้ตรวจบนอุปกรณ์จริงทุกฟีเจอร์ (ผู้ใช้ใช้ iPad)

## ข้อควรจำเมื่อสลับบัญชี
- เก็บงานใน git เท่านั้น (commit + push + PR) เพราะแต่ละบัญชีไม่เห็นแชตของอีกบัญชี
- รัน `npm test` ก่อนเปิด PR; migration เพิ่มอย่างเดียว ห้ามแตะข้อมูลเดิม
- ห้ามทำเรื่องที่ย้อนกลับไม่ได้ (deploy production, migrate D1, ลบข้อมูล, เปลี่ยน secret) โดยไม่ถามผู้ใช้

## เทมเพลต — กรอกก่อนโควต้าหมด (ไม่มีความลับ)
```
วันที่/เวลา:
กำลังทำ: (ชื่องาน, branch, เลข PR)
ทำเสร็จแล้ว:
ยังค้าง / ขั้นต่อไป:
รันเทสต์ล่าสุด: (ผ่าน/ไม่ผ่าน อะไร)
ต้องให้ผู้ใช้ทำ:
ข้อควรระวัง:
```
เมื่อกรอกแล้วให้ commit/push (หรือส่งเป็นข้อความถึงเซสชันใหม่ทางแชต) แล้วแทนที่หัวข้อ "สถานะล่าสุด" ด้วยข้อมูลใหม่
