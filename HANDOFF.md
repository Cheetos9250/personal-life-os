# HANDOFF.md — ส่งต่องานระหว่างบัญชี Claude

ไฟล์นี้ให้ Claude เซสชันใหม่ (บัญชีไหนก็ได้) ทำงานต่อจากเซสชันก่อนหน้าได้ทันที
ภาพรวมระบบและวิธีตั้งค่าอยู่ใน [README.md](README.md) (ไม่ซ้ำที่นี่). Gemini: [docs/gemini.md](docs/gemini.md). Deploy จริง: [docs/PRODUCTION_DEPLOY_RUNBOOK.md](docs/PRODUCTION_DEPLOY_RUNBOOK.md). ระบบคู่กัน: Study OS (repo `study-os`, มี AGENTS.md + HANDOFF.md ของตัวเอง)

## ⛔ ห้ามใส่ความลับหรือข้อมูลส่วนตัวในไฟล์นี้
บัญชี Claude สำรองเป็นบัญชีร่วมที่คนอื่นเปิดดูได้. **ห้ามเขียน** token, API key, รหัสผ่านแอป, อีเมล, ยอดเงิน/รายการเงิน, ข้อมูลสุขภาพ/สกินแคร์/บันทึกส่วนตัว หรือข้อมูลบัญชีใดๆ ลงในไฟล์นี้ แชต หรือ commit. เขียนได้แค่ "ชื่อ" ของ secret (เช่น `GEMINI_READ_TOKEN`) ไม่ใช่ค่า. ถ้าต้องใช้ค่า ให้ผู้ใช้ตั้งเองใน GitHub Secrets

## เริ่มเซสชันใหม่ — วางข้อความนี้
> อ่าน README.md กับ HANDOFF.md ใน repo นี้ แล้วทำงานต่อจากหัวข้อ "สถานะล่าสุด" ตอบเป็นไทยสั้นๆ ห้ามใส่ความลับหรือข้อมูลส่วนตัวใน repo หรือแชต

## สถานะล่าสุด (อัปเดต 29 พ.ย. 2026 เย็น)
> **สถานะรวมทุกระบบอยู่ที่ไฟล์เดียว: `STATUS.md` ใน repo private `second-brain`** — อ่านก่อนเริ่ม และอัปเดตที่นั่นเมื่อจบงาน. ที่นี่เก็บแค่รายละเอียดของ Life OS

**PR #82 (branch `claude/practical-fermi-bpk2xq`) รอ merge:** Classroom เข้า Life OS ตรง (`/api/classroom-sync`) + Skincare ย้ายไปอยู่ใต้แท็บ Habits (ไม่มีแท็บ Skincare แล้ว; ข้อมูล/API เดิมไม่แตะ). เทสต์ในเครื่อง 325/325 ผ่าน
**GitHub Actions ไม่รัน** (ทุก job จบใน 1–3 วิ ไม่มี log ตั้งแต่ 28 พ.ย.) — น่าจะนาที/บิลของบัญชี ไม่ใช่โค้ด. รอรอบบิลใหม่ 1 ธ.ค. แล้ว Re-run

**ต้องให้ผู้ใช้ทำ (ตามลำดับ):** Re-run Actions → merge #82 → ตั้ง secret `CLASSROOM_SYNC_TOKEN` → deploy production (ผู้ใช้ยืนยันเอง) → อัปเดตสคริปต์ `Classroom - Course Sync` (โค้ดใหม่ + scope `script.external_request` + Script properties `LIFE_OS_URL`, `CLASSROOM_SYNC_TOKEN`) → ตรวจ 1–2 วัน → เริ่มเลิกใช้ Notion
งานเล็กค้าง: rename repo `Case-os` → `case-os`; Drive: Odos → `04_Archives`, ไฟล์ HSK → `03_Resources/Chinese (HSK)`, ล้าง Inbox บัญชีมหาวิทยาลัย, รวมโฟลเดอร์ Case Competition

## การตัดสินใจ 29 พ.ย. 2026 (ระบบรวมของผู้ใช้)
ผลจากการสำรวจระบบทั้งหมด (GitHub + Google Drive) กับผู้ใช้ — ยังไม่ได้แก้โค้ดใดๆ ตามนี้ ให้ทำทีละ PR และถามผู้ใช้ก่อนเริ่มแต่ละข้อ

**ทิศทาง: ทำให้ Life OS เล็กลง** (ผู้ใช้ไม่อยากให้ฟีเจอร์เยอะเกินไป)
1. **แยก Money OS** เป็น repo/Worker/D1 ของตัวเอง: รายจ่าย/รายรับ, สลิป, ยอดบัญชี, บิล, หมวด. ย้ายข้อมูลแบบ copy + ตรวจยอดให้ตรงก่อน แล้วค่อยปิดหน้าเงินใน Life OS (ไม่ลบข้อมูลเดิม). **Telegram ใช้บอทเดิม** ส่งต่อ `lunch 65` / สลิป ไป Money OS. Today ของ Life OS แสดงแค่สรุป 1 บรรทัด (อ่านจาก Money OS แบบเดียวกับที่อ่าน Study OS)
2. **แยกคลังคลิป** เป็นแอปของตัวเอง
3. **รวม Skincare เข้า Habits** (ข้อมูลเดิมต้องอยู่ครบ)
4. **เลิกใช้ Notion:** ⚠️ ตอนนี้งานจาก Google Classroom เข้า Life OS ผ่าน Notion: Apps Script `Classroom - Notion Task Sync` (บัญชีมหาวิทยาลัย, trigger ทุกเช้า) เขียนงานลงฐาน Task ใน Notion ตัวเดียวกับ `NOTION_TASK_DATA_SOURCE` แล้ว Life OS อ่านทุก 15 นาที. **ห้ามปิดสคริปต์นั้นหรือ Notion sync ก่อน** ทางใหม่ทำงานและตรวจว่างานขึ้นครบแล้ว — ทางใหม่ = `POST /api/classroom-sync` + `tools/google/classroom-course-sync.gs` (README แถว Google Classroom; ต้องตั้ง secret `CLASSROOM_SYNC_TOKEN` แล้ว deploy) — ลำดับ: ทางใหม่ → ตรวจ → ปิด trigger สคริปต์ → export Notion → ปิด Notion sync และบอทข่าว. ข่าวย้ายไป **Google Doc "News Digest"** (เขียนโดยงานตามเวลาของ Claude) เป็นที่เก็บหลัก; ข่าวที่มีประโยชน์ผู้ใช้คัดเข้า Obsidian เอง. ให้ผู้ใช้ export Notion ก่อน แล้วค่อยลบ secret `NOTION_*`
5. **VocaBLoom แยก repo** ออกจาก study-os (ใช้ progress Worker เดิม ห้ามทำให้ข้อมูลที่ sync ไว้หาย)
6. **ไม่ใช้ Anki** (Study OS มี spaced repetition แล้ว)
7. **Inbox จุดเดียว = Life OS Quick Inbox** (Telegram / Shortcuts / แอป) คัดสัปดาห์ละครั้ง

**ทำเสร็จแล้ว (นอก repo):**
- Google Drive ทั้งบัญชีส่วนตัวและบัญชีมหาวิทยาลัยจัดเป็น **PARA**: `00_Inbox`, `01_Projects` (`<ปี>-<เทอม> Semester/<วิชา>`), `02_Areas`, `03_Resources`, `04_Archives`, `99_System`. โฟลเดอร์ `Life OS for Gemini`, `Study OS for Gemini`, `Study OS Questions` ยังอยู่ที่ root — **ห้ามย้าย/เปลี่ยนชื่อ** (Study OS inbox script หาโฟลเดอร์ Questions ด้วยชื่อ)
- Apps Script ตั้งชื่อแบบ `<ระบบ> - <หน้าที่>` แล้ว (เช่น `Life OS - Gemini Doc`, `Study OS - Question Inbox`) และย้ายไป `99_System`
- **Classroom - Course Sync** (Apps Script ในบัญชีมหาวิทยาลัย) copy ไฟล์จาก Google Classroom ลงโฟลเดอร์วิชาใน Drive ส่วนตัวทุก 6 ชม.; เทอมใหม่สร้างโฟลเดอร์เทอมให้เอง

- **Second Brain (Obsidian)** อยู่ใน GitHub repo private `second-brain` (iCloud เต็ม จึงไม่ใช้). iPad ใช้ Obsidian + ปลั๊กอิน Git (pull/commit-and-sync ทุก 10 นาที) ทดสอบส่งขึ้นได้แล้ว; คอมมหาวิทยาลัยแก้บน github.com. token เก็บในเครื่อง iPad เท่านั้น

**ยังไม่ได้ทำ:** สคริปต์ Google Sync (Calendar/Gmail → Life OS) ไม่พบใน Drive — อาจยังไม่ได้ติดตั้ง

## งานที่เปิดอยู่
ตามลำดับที่ผู้ใช้เลือก (หลังสอบ 1 ธ.ค.): ~~Obsidian~~ ✓ → ~~Skincare เข้า Habits~~ ✓ (#82) → ข่าว/เลิก Notion (รอทาง Classroom ใหม่) → Money OS → คลังคลิป / VocaBLoom. ถามผู้ใช้ก่อนเริ่มแต่ละข้อ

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
