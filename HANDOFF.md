# HANDOFF.md — ส่งต่องานระหว่างบัญชี Claude

ไฟล์นี้ให้ Claude เซสชันใหม่ (บัญชีไหนก็ได้) ทำงานต่อจากเซสชันก่อนหน้าได้ทันที
ภาพรวมระบบและวิธีตั้งค่าอยู่ใน [README.md](README.md) (ไม่ซ้ำที่นี่). Gemini: [docs/gemini.md](docs/gemini.md). Deploy จริง: [docs/PRODUCTION_DEPLOY_RUNBOOK.md](docs/PRODUCTION_DEPLOY_RUNBOOK.md). ระบบคู่กัน: Study OS (repo `study-os`, มี AGENTS.md + HANDOFF.md ของตัวเอง)

## ⛔ ห้ามใส่ความลับหรือข้อมูลส่วนตัวในไฟล์นี้
บัญชี Claude สำรองเป็นบัญชีร่วมที่คนอื่นเปิดดูได้. **ห้ามเขียน** token, API key, รหัสผ่านแอป, อีเมล, ยอดเงิน/รายการเงิน, ข้อมูลสุขภาพ/สกินแคร์/บันทึกส่วนตัว หรือข้อมูลบัญชีใดๆ ลงในไฟล์นี้ แชต หรือ commit. เขียนได้แค่ "ชื่อ" ของ secret (เช่น `GEMINI_READ_TOKEN`) ไม่ใช่ค่า. ถ้าต้องใช้ค่า ให้ผู้ใช้ตั้งเองใน GitHub Secrets

## เริ่มเซสชันใหม่ — วางข้อความนี้
> อ่าน README.md กับ HANDOFF.md ใน repo นี้ แล้วทำงานต่อจากหัวข้อ "สถานะล่าสุด" ตอบเป็นไทยสั้นๆ ห้ามใส่ความลับหรือข้อมูลส่วนตัวใน repo หรือแชต

## สถานะล่าสุด (อัปเดต 1 ธ.ค. 2026)
> **สถานะรวมทุกระบบอยู่ที่ไฟล์เดียว: `STATUS.md` ใน repo private `second-brain`** — อ่านก่อนเริ่ม และอัปเดตที่นั่นเมื่อจบงาน. ที่นี่เก็บแค่รายละเอียดของ Life OS

**production deploy แล้วถึง #78** (10 ธ.ค., Actions "Test and Deploy" บน `main`). repo เป็น **public** (ทุก push รัน secret scan)
- Classroom เข้า Life OS ตรง (`/api/classroom-sync`, #82) ข้ามโพสต์ "Late submission" (#89); สคริปต์ส่งงานเข้า Study OS ได้ด้วย (ไม่บังคับ, #88). Skincare อยู่ใต้แท็บ Habits
- Notion ปิดแล้ว (`NOTION_RETIRED = "true"`, #83); deploy ลบ secret `NOTION_READ_TOKEN`/`NOTION_TOKEN` ออกจาก Worker (#84). แถว Notion เดิมยังอยู่ใน D1 แค่ซ่อน
- ข่าว: Google Doc "News Digest" → Apps Script `Life OS - News Push` → `/api/news-push` → บอทตัวเดียวกับที่เหลือ 07:00 (#85, #111, `docs/news.md`). ตรวจ 1 ม.ค. 2027: Doc ว่าง ไม่มีงานรายวันเขียนข่าว จึงยังไม่เคยส่งข่าวออกจริง — รอผู้ใช้เลือกว่าใครเขียน
- Telegram แยกห้อง (#111, `docs/telegram-rooms.md`): secret `TELEGRAM_ROOMS` ใช้ค่าเดียวกันใน money-os. ไม่ตั้ง = แชตส่วนตัว. บอทข่าวเก่า (`TELEGRAM_NEWS_BOT_TOKEN`) โค้ดเลิกใช้แล้ว เหลือลบใน `deploy.yml`, `.dev.vars.example` และ secret หลังเห็นข่าวเข้าห้องข่าว
- Sophia จำบทสนทนา + ตอบคำถาม (`src/agent.js`, migration `0018_chat_messages`): Workers AI เลือกเครื่องมืออ่าน 6 ตัว ตอบเป็นอังกฤษ เก็บ 20 ข้อความล่าสุดแยกตามแชตและหัวข้อ · ข้อความที่มีตัวเลข (ยกเว้นปี) ไม่ผ่านตัวเลือกเครื่องมือ (`mayBeNote`) · ตอบไม่ได้ = เข้าเส้นทางบันทึกเดิม · คำถามนับรวมกับ captures ในโควตา 24 ชม. · สวิตช์ Money OS ยังปิด จึงตอบว่าอ่านเงินไม่ได้ เพราะตารางเงินใน Life OS หยุดตั้งแต่ 28 พ.ย. 2026 · วัดการเลือกเครื่องมือด้วย `eval.yml` (tools-a, b, c)
- บล็อกเรียน (Today + Telegram) ตัดวิชาที่ Study OS บอกว่าจบแล้ว (#86–#87)
- หน้าตาแบบ Study OS (พื้นเทาอ่อน กล่องขาว มุม 8px ตั้งแต่ 30 ธ.ค. 2026), ไอคอนชุดคีย์บอร์ดสีเข้ม, ไม่โหลด Google Fonts (#92); Today ซ่อนการ์ดว่าง (#93); ไม่มีคอลัมน์ "Tell AI" แล้ว ช่องจดเร็วชื่อ "Quick note" (#94). หลักออกแบบอยู่ใน `AGENTS.md`

**11–12 ธ.ค. 2026:** ปุ่ม Sign in with Google ข้างรหัสผ่าน (#102), ไอคอนใหม่ (#98, #103), แอปเปิดใต้ `/life/` ของที่อยู่รวมทุกแอปได้ (#104; วิธีอยู่ใน `gateway/README.md` ของ Money OS)

**28 ธ.ค. 2026 (branch `claude/ux-polish`; สถานะ deploy ดูที่ `STATUS.md`):** ตรวจและแก้ UX/UI. แต่ละหน้ามีที่อยู่ของตัวเอง (`#plan`) ปุ่ม Back/Forward และ reload จึงอยู่หน้าเดิม; หน้าที่โหลดไม่ได้ขึ้นแถบ "Could not load this page" + ปุ่ม Try again แทน `HTTP 500`; ข้อความจางอ่านชัดขึ้น; กราฟมีสีทึบ; สไตล์อยู่ท้าย `public/styles.css`. ตรวจในเครื่องด้วยข้อมูลตัวอย่างเท่านั้น ยังไม่ได้ลองบน iPad จริง

**2 ม.ค. 2027 (branch `claude/health-page`; สถานะ merge/deploy ดูที่ `STATUS.md`):** หน้า Health (`public/health.js`, `src/health.js`, `/api/vitals`, migration `0019_health`). วิธีใช้อยู่ใน README หัวข้อ Health. ต้องรัน migration 0019 บน production ก่อนใช้ (workflow deploy ทำให้). ห้ามต่อ `health_entries`/`food_log` เข้า Gemini, Sophia, สรุป AI หรือ Telegram โดยไม่ถามเจ้าของ (ยกเว้นคำถามยืนยันลบของ `os-mcp` ที่เจ้าของอนุมัติ 3 ม.ค. 2027: แสดงแค่ชนิด วัน เวลา). Food Log นำเข้าด้วยการเลือกไฟล์ (ดึงจาก GitHub เองต้องใช้ token = ยังไม่ทำ)

**3 ม.ค. 2027** เพิ่ม [`mcpActions` และปุ่มยืนยันใน Telegram ส่วนตัว](docs/mcp.md) ฝั่ง Life OS แล้ว ต้อง deploy `os-mcp` และตั้ง `MCP_CONFIRM_KEY` ให้ตรงกันทั้งสองฝั่งก่อน deploy Life OS ที่มี binding `MCP_CONFIRM`

**สวิตช์ Money OS (#91) และ Clips OS (#90) merge แล้ว (2 ธ.ค.) แต่ปิดไว้** — ไม่เปลี่ยนอะไรจนกว่าจะตั้ง binding + secret + เปิดสวิตช์ใน `wrangler.toml` (ต้องถามผู้ใช้; `docs/money-os.md`, `docs/clips-os.md`). PR เก่า #51–#77 ยังเปิดค้าง (ไอเดียฟีเจอร์ก่อนตัดสินใจทำ Life OS ให้เล็กลง) — ถามผู้ใช้ก่อนว่าจะปิดหรือเก็บ
งานเล็กค้าง (นอก repo): rename repo `Case-os` → `case-os`; Drive: Odos → `04_Archives`, ไฟล์ HSK → `03_Resources/Chinese (HSK)`, ล้าง Inbox บัญชีมหาวิทยาลัย, รวมโฟลเดอร์ Case Competition

**ความปลอดภัย (#78, deploy แล้ว 10 ธ.ค.):** Gemini ได้รับ Journal/Check-in/Skincare/ยอดบัญชีเฉพาะเมื่อ repo variable `GEMINI_SHARE_PRIVATE=on` (ตอนนี้ **on** ตามที่เจ้าของเลือก; ลบ variable แล้ว deploy = ซ่อน, และต้องวาง `tools/gemini/life-os-doc.gs` ใหม่ใน Apps Script เพื่อล้างแท็บเก่า); ล็อกอินผิดจำกัด 5 ครั้ง/IP เพดานรวม 200; ผูก Telegram ต้องส่งรหัส 6 หลัก; จำกัด AI วันละ 80 ข้อความ / 30 สลิป; ไอเดียเก็บใน Quick Inbox (migration `0017_ideas_into_inbox` รันแล้ว)

## การตัดสินใจ 29 พ.ย. 2026 (ระบบรวมของผู้ใช้)
ผลจากการสำรวจระบบทั้งหมด (GitHub + Google Drive) กับผู้ใช้ — ทำทีละ PR และถามผู้ใช้ก่อนเริ่มแต่ละข้อ. ทำแล้ว: ข้อ 3 (#82), ข้อ 4 (#83–#85); ข้อ 1–2 สวิตช์อยู่ใน #91/#90 (merge แล้ว, ปิดไว้)

**ทิศทาง: ทำให้ Life OS เล็กลง** (ผู้ใช้ไม่อยากให้ฟีเจอร์เยอะเกินไป)
1. **แยก Money OS** เป็น repo/Worker/D1 ของตัวเอง: รายจ่าย/รายรับ, สลิป, ยอดบัญชี, บิล, หมวด. ย้ายข้อมูลแบบ copy + ตรวจยอดให้ตรงก่อน แล้วค่อยปิดหน้าเงินใน Life OS (ไม่ลบข้อมูลเดิม). **Telegram ใช้บอทเดิม** ส่งต่อ `lunch 65` / สลิป ไป Money OS. Today ของ Life OS แสดงแค่สรุป 1 บรรทัด (อ่านจาก Money OS แบบเดียวกับที่อ่าน Study OS)
2. **แยกคลังคลิป** เป็นแอปของตัวเอง
3. ✓ **รวม Skincare เข้า Habits** (#82) (ข้อมูลเดิมต้องอยู่ครบ)
4. ✓ **เลิกใช้ Notion** (ทำแล้ว 30 พ.ย., #83–#85; ข้อความด้านล่างเป็นบันทึกเดิม): ⚠️ ตอนนี้งานจาก Google Classroom เข้า Life OS ผ่าน Notion: Apps Script `Classroom - Notion Task Sync` (บัญชีมหาวิทยาลัย, trigger ทุกเช้า) เขียนงานลงฐาน Task ใน Notion ตัวเดียวกับ `NOTION_TASK_DATA_SOURCE` แล้ว Life OS อ่านทุก 15 นาที. **ห้ามปิดสคริปต์นั้นหรือ Notion sync ก่อน** ทางใหม่ทำงานและตรวจว่างานขึ้นครบแล้ว — ทางใหม่ = `POST /api/classroom-sync` + `tools/google/classroom-course-sync.gs` (README แถว Google Classroom; ต้องตั้ง secret `CLASSROOM_SYNC_TOKEN` แล้ว deploy) — ลำดับ: ทางใหม่ → ตรวจ → ปิด trigger สคริปต์ → export Notion → ปิด Notion sync และบอทข่าว. ข่าวย้ายไป **Google Doc "News Digest"** (เขียนโดยงานตามเวลาของ Claude) เป็นที่เก็บหลัก; ข่าวที่มีประโยชน์ผู้ใช้คัดเข้า Obsidian เอง. ให้ผู้ใช้ export Notion ก่อน แล้วค่อยลบ secret `NOTION_*`
5. **VocaBLoom แยก repo** ออกจาก study-os (ใช้ progress Worker เดิม ห้ามทำให้ข้อมูลที่ sync ไว้หาย)
6. **ไม่ใช้ Anki** (Study OS มี spaced repetition แล้ว)
7. **Inbox จุดเดียว = Life OS Quick Inbox** (Telegram / Shortcuts / แอป) คัดสัปดาห์ละครั้ง

**ทำเสร็จแล้ว (นอก repo):**
- Google Drive ทั้งบัญชีส่วนตัวและบัญชีมหาวิทยาลัยจัดเป็น **PARA**: `00_Inbox`, `01_Projects` (`<ปี>-<เทอม> Semester/<วิชา>`), `02_Areas`, `03_Resources`, `04_Archives`, `99_System`. โฟลเดอร์ `Life OS for Gemini`, `Study OS for Gemini`, `Study OS Questions` ยังอยู่ที่ root — **ห้ามย้าย/เปลี่ยนชื่อ** (Study OS inbox script หาโฟลเดอร์ Questions ด้วยชื่อ)
- Apps Script ตั้งชื่อแบบ `<ระบบ> - <หน้าที่>` แล้ว (เช่น `Life OS - Gemini Doc`, `Study OS - Question Inbox`) และย้ายไป `99_System`
- **Classroom - Course Sync** (Apps Script ในบัญชีมหาวิทยาลัย) copy ไฟล์จาก Google Classroom ลงโฟลเดอร์วิชาใน Drive ส่วนตัวภายในไม่กี่นาทีหลังมีเมลจาก Classroom (และทุก 5 นาที); เทอมใหม่สร้างโฟลเดอร์เทอมให้เอง

- **Second Brain (Obsidian)** อยู่ใน GitHub repo private `second-brain` (iCloud เต็ม จึงไม่ใช้). iPad ใช้ Obsidian + ปลั๊กอิน Git (pull/commit-and-sync ทุก 10 นาที) ทดสอบส่งขึ้นได้แล้ว; คอมมหาวิทยาลัยแก้บน github.com. token เก็บในเครื่อง iPad เท่านั้น

**ยังไม่ได้ทำ:** สคริปต์ Google Sync (Calendar/Gmail → Life OS) ไม่พบใน Drive — อาจยังไม่ได้ติดตั้ง

## งานที่เปิดอยู่
ตามลำดับที่ผู้ใช้เลือก (หลังสอบ 1 ธ.ค.): ~~Obsidian~~ ✓ → ~~Skincare เข้า Habits~~ ✓ (#82) → ~~ข่าว/เลิก Notion~~ ✓ (#83–#85) → **Money OS** (repo `money-os`; สวิตช์ใน Life OS = #91) → คลังคลิป (Clips OS; สวิตช์ #90) / VocaBLoom. ถามผู้ใช้ก่อนเริ่มแต่ละข้อ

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
