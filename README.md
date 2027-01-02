# Personal Life OS

> **สถานะ (1 ธ.ค. 2026):** V1–V4 ด้านล่างใช้งานจริงแล้ว และ deploy production ล่าสุดถึง #94. หน้าตาเป็น Bento แบบเดียวกับ Study OS (พื้นขาว การ์ดนุ่ม ฟอนต์ของเครื่อง ไม่โหลด Google Fonts). **Notion เลิกใช้แล้ว** (`NOTION_RETIRED = "true"` ใน `wrangler.toml`; แถวเดิมยังอยู่ใน D1 แค่ซ่อน). แผนต่อไป: ทำ Life OS ให้เล็กลง โดยแยกเงินไป **Money OS** และคลิปไป **Clips OS** ([docs/money-os-plan.md](docs/money-os-plan.md), [docs/clips-plan.md](docs/clips-plan.md)). รายละเอียดงานค้าง: [HANDOFF.md](HANDOFF.md). รายการเอกสาร: [docs/README.md](docs/README.md)

## พื้นฐาน (Phase 1)


**Capture → Organize → Plan → Track**: พิมพ์โน้ตสั้นๆ ครั้งเดียว (ช่อง Quick note) ระบบแยกเป็นรายจ่าย / นัดหมาย / งาน / ไอเดีย บันทึกเฉพาะสิ่งที่ปลอดภัย ที่เหลือรอคุณยืนยัน แล้วแสดงบนหน้า Today

| ส่วน | เทคโนโลยี | ไฟล์ |
| --- | --- | --- |
| หน้าแอป (PWA) | HTML/CSS/JS ไม่มี framework | `public/` |
| API | Cloudflare Worker | `src/worker.js` |
| ฐานข้อมูล | Cloudflare D1 (SQLite), เงินเก็บเป็นสตางค์ | `migrations/0001_init.sql` |
| AI | Cloudflare Workers AI (ฟรีตามโควตารายวัน) — สลับเป็น Claude/OpenAI ได้ด้วย `AI_PROVIDER`; AI แปลภาษาเท่านั้น วันที่ สิทธิ์ การบันทึก ทำในโค้ด | `src/extract.js`, `src/core/` |
| Login | Cloudflare Access + Worker ตรวจ JWT ซ้ำ (ปิดไว้ก่อนถ้าตั้งค่าไม่ครบ) | `src/auth.js` |
| Deploy | GitHub Actions: test → D1 migrate → deploy → smoke test | `.github/workflows/deploy.yml` |

## V1: การเงิน + คลังคลิป

| ฟีเจอร์ | ทำงานยังไง |
| --- | --- |
| จดเงินเร็ว | หน้า การเงิน → พิมพ์ `กินข้าว 50` / `เติมน้ำมัน 500` / `เงินเดือน 15000` → AI แยกรายการ จำนวนเงิน หมวด (ใช้ pipeline เดียวกับ Quick note) |
| หมวด | ค่าเริ่มต้น Food · Transport · Fuel · Skincare · Medicine · Salary · Other (`src/core/categories.js`) — แก้ได้ที่ Settings; เปลี่ยนหมวดรายการเดียวได้โดยแตะชิปหมวด; หมวดไทยเก่า (อาหาร ฯลฯ) แสดงเป็นอังกฤษอัตโนมัติ ไม่เขียนทับข้อมูลเดิม |
| สลิป | 📷 อัปสลิป → AI อ่านยอด วันที่ (แปลง พ.ศ. ในโค้ด) ผู้รับ เลขอ้างอิง → **คุณตรวจแล้วกดยืนยันเท่านั้น** จึงบันทึก; สลิปเลขอ้างอิงซ้ำถูกปฏิเสธ; รูปไม่ถูกเก็บ |
| เงินไปไหน | สรุปรายเดือน รายจ่าย/รายรับ/คงเหลือ, % ตามหมวด, กราฟ 6 เดือน, เลื่อนดูเดือนก่อน |
| คลังคลิป | วางลิงก์ TikTok/YouTube/IG/Facebook → ดึงชื่อ/แคปชันจากลิงก์ → AI สรุป + ประเด็นสำคัญ + แท็กทันที; ค้นหา, กรอง ยังไม่ดู/ดูแล้ว; Android แชร์ลิงก์เข้าแอปได้ (Share → Life OS) |

**ข้อจำกัดที่ควรรู้:** AI ไม่ได้ “ดูวิดีโอ” — สรุปจากชื่อ แคปชัน คำอธิบาย และโน้ตของคุณ; TikTok/YouTube ได้ข้อมูลดี, IG/Facebook มักบล็อกการดึงข้อมูล ให้ใส่โน้ตสั้นๆ ช่วย. ถ้า AI ล่ม คลิปยังถูกเซฟและกด “ลองสรุปอีกครั้ง” ได้

**ค่าใช้จ่าย AI:** ไม่ใส่ key ก็ใช้ได้ — ทุกอย่างวิ่งบน Workers AI (โควตาฟรีรายวันของ Cloudflare). ถ้าใส่ `ANTHROPIC_API_KEY` ระบบจะใช้ Claude Haiku อ่าน **สลิป** (แม่นกว่ากับภาษาไทย ประมาณไม่ถึง 1 สตางค์ต่อรูป); ถ้าอยากให้ Claude ทำทุกอย่าง (จดเงิน/สรุปคลิป) เพิ่ม `AI_PROVIDER = "claude"` ใน `[vars]` ของ `wrangler.toml`

## V2: นิสัย · บันทึก · เป้าหมาย · สกินแคร์ · สรุป

| ฟีเจอร์ | ทำงานยังไง |
| --- | --- |
| Habits | หน้า Life → Habits: เพิ่มนิสัย, แตะวันเพื่อติ๊ก (แก้ย้อนหลังได้ 7 วัน), streak ปัจจุบัน + ดีที่สุด |
| Journal | เขียนบันทึก + mood 1–5 + วันที่, ค้นหา, แก้ไข/ลบ |
| Goals | เป้าหมายระยะยาว + เหตุผล + วันเป้าหมาย; มีขั้นตอน = % คิดจากขั้นที่ติ๊ก, ไม่มี = เลื่อน % เอง; Done / Drop / Reopen |
| Skincare | อยู่ใต้แท็บ Habits (ไม่มีแท็บแยกแล้ว ข้อมูล/API เดิมไม่เปลี่ยน): ติ๊กรูทีนเช้า/กลางคืน (แสดงลำดับผลิตภัณฑ์), ให้คะแนนผิว 1–5 + ปัญหาผิว + โน้ต, กราฟ 30 วัน + บอกว่า “Improving / Steady / Getting worse”, รูปความคืบหน้า (บีบอัดในเครื่องก่อนส่ง เก็บใน D1) เทียบรูปแรกกับล่าสุด, รายการผลิตภัณฑ์ + วันเปิดใช้ |
| สรุป | Today → “Today at a glance” (เงินวันนี้, นิสัย, คลิปที่ยังไม่ดู, สกินแคร์, บันทึก); Progress → สรุป 7 วันล่าสุดเทียบสัปดาห์ก่อน |

Study อยู่ใน Study OS (เมนู Study ลิงก์ไปที่นั่น). ตารางใหม่อยู่ใน `migrations/0011_life.sql` และรวมอยู่ใน “Download all data”.

## V3: Inbox · งาน/โปรเจกต์ · บิล · เช็กอินรายวัน

| ฟีเจอร์ | ทำงานยังไง |
| --- | --- |
| Quick Inbox | หน้า Plan: พิมพ์อะไรก็ได้ → Keep; ภายหลังกด To task (ไป Backlog) / Sorted / Delete |
| Task board | Backlog / Doing / Done (iPad เห็น 3 คอลัมน์, มือถือสลับด้วยแท็บ); แตะชื่องานเพื่อแก้ชื่อ วันส่ง ความสำคัญ โปรเจกต์ เป้าหมาย; งานเดิมใช้สถานะเดิม (paused อยู่ใน Backlog) |
| Projects | กลุ่มงาน + ผูกกับ Goal ได้, % จากงานที่ Done; ลบโปรเจกต์แล้วงานยังอยู่ |
| Bills | หน้า Money → Bills & subscriptions: รายเดือน/ปี/สัปดาห์, เตือนบน Today ก่อนตัด (ค่าเริ่มต้น 3 วัน); Paid = บันทึกรายจ่ายให้อัตโนมัติแล้วเลื่อนไปรอบหน้า (กดซ้ำไม่บันทึกซ้ำ), Skip = เลื่อนโดยไม่บันทึก |
| Check-in | Today: เช้า (ชั่วโมงนอน, คุณภาพการนอน, พลังงาน) และเย็น (อารมณ์, พลังงาน, น้ำกี่แก้ว), แตะแล้วบันทึกทันที; Progress แสดงค่าเฉลี่ยสัปดาห์ + กราฟพลังงาน |

| Study OS | งานและวันสอบจาก Study OS (อ่านอย่างเดียว) โชว์บน Today (งานที่ส่งภายใน 2 วัน + แถบวันสอบ 7 วัน) และในหน้า Plan → “From Study OS”; ดึงจาก Worker `study-os-gemini-mcp` (`GET /plan`, ถ้ายังไม่มีจะอ่าน `/export` แทน) ทุก ~10 นาทีตอนเปิดแอป; ติ๊กเสร็จใน Study OS เอง. ต้องตั้ง GitHub secret `STUDY_OS_TOKEN` = token เดียวกับ `GEMINI_MCP_TOKEN` ของ study-os แล้ว deploy |

ตารางใหม่อยู่ใน `migrations/0012_plan.sql` (เพิ่มอย่างเดียว ไม่แตะข้อมูลเดิม) และรวมอยู่ใน “Download all data” กับ Gemini (Doc, แท็บ Inbox/Projects/Board/Bills/Checkins ใน Sheet, MCP tool `get_plan`).

## Health: สุขภาพที่จดเองที่บ้าน

| ฟีเจอร์ | ทำงานยังไง |
| --- | --- |
| จดค่า | หน้า Health (`#health`; มือถืออยู่ใน Life → Health): น้ำหนัก รอบเอว ความดัน น้ำตาล ออกกำลังกาย นัดหมอ ผลแล็บ; แก้และลบได้. น้ำใช้ค่าเดียวกับ Check-in (`checkins.water`) |
| กราฟ | 30 วัน / 90 วัน / 1 ปี แตะจุดเพื่อดูค่า; แสดงตัวเลขอย่างเดียว ไม่ตัดสินว่าสูงหรือต่ำ |
| ใบสรุปให้หมอ | ปุ่ม Summary for doctor → ใบภาษาไทย 1 หน้า A4 พิมพ์หรือบันทึกเป็น PDF; ชื่อเว้นว่างให้เขียนเอง |
| Food Log | เลือกไฟล์ `Food Log.md` จากเครื่อง แอปอ่านแล้วแทนที่สำเนาเดิมทั้งชุด (ไฟล์ต้นฉบับไม่ถูกแก้) |

API คือ `/api/vitals` (`/api/health` เป็นตัวเช็กว่าระบบยังอยู่ คนละเรื่องกัน). ตาราง `health_entries` และ `food_log` อยู่ใน `migrations/0019_health.sql` และรวมอยู่ใน “Download all data”. Gemini และสรุป AI เดิมยังไม่อ่านสองตารางนี้ น้ำยังไปตามทางเดิมของ Check-in.

[`mcpActions`](docs/mcp.md) ให้ `os-mcp` อ่านและบันทึกผ่าน service binding เท่านั้น การลบต้องยืนยันใน Telegram ส่วนตัว ซึ่งจะแสดงสรุปรายการที่จะลบด้วย

## V4: สรุปด้วย AI · Telegram · จดเร็ว · Google

**ถาม Sophia ใน Telegram** เมื่อใช้ Workers AI บอทเลือกเครื่องมืออ่านข้อมูลจาก 6 ตัวแล้วตอบเป็นภาษาอังกฤษ ถามต่อได้จาก 20 ข้อความล่าสุดของผู้ใช้และบอทรวมกัน แยกตามแชตและหัวข้อ ข้อความละไม่เกิน 500 ตัวอักษร ประวัตินี้ไม่รวมใน Download all data ข้อความที่มีตัวเลข (ยกเว้นปี) เข้าเส้นทางบันทึกเดิมทันที เพื่อไม่ให้รายจ่ายหาย คำถามเรื่องเงินตอบได้เมื่อเปิดสวิตช์ Money OS เท่านั้น (`docs/money-os.md`)

| ฟีเจอร์ | ทำงานยังไง |
| --- | --- |
| สรุปด้วย AI | Today: "Morning plan" (ก่อน 15:00) / "Evening review"; Progress: "Week in review" — เขียนจากตัวเลขที่แอปมีอยู่ (บิล สอบ งาน นิสัย รายจ่าย เช็กอิน ปฏิทิน) `GET /api/digest?kind=morning\|evening\|week`; ถ้า AI ใช้ไม่ได้จะเป็นข้อความธรรมดาแทน (`src/digest.js`) |
| ช่องจดเร็ว | แถบบนสุดของ Today (Quick note); แผงยืนยันเลื่อนออกมาเฉพาะตอนมีรายการต้องยืนยัน (ไม่มีคอลัมน์ "Tell AI" แล้ว) |
| Telegram (ส่งออก) | บอทของคุณเองส่ง สรุปเช้า ~07:00, เย็น ~21:00, สัปดาห์ (อาทิตย์) และเตือนเมื่อถึงกำหนด (บิล งานที่ครบวันนี้ งาน/สอบจาก Study OS นัดใน 45 นาที); ส่งซ้ำไม่ได้ (`notify_log`); สรุปเช้าปิดท้ายด้วยบล็อก 📚 Study OS (การ์ด/โจทย์ทบทวนที่ถึงกำหนด, บทที่อ่อน, ความแม่น 7 วัน) จาก `GET /digest` ของ Worker `study-os-gemini-mcp` (อ่านอย่างเดียว, ใช้ `STUDY_OS_TOKEN` เดิม; ถ้า Study OS ยังไม่ deploy `/digest` หรือล่ม จะส่งสรุปเช้าตามปกติโดยไม่มีบล็อกนี้); **Weekly review วันอาทิตย์** (~21:00 และคำสั่ง `/week`): สรุปเงิน/นิสัย/งาน + บล็อก 📚 Study OS + คำถาม 3 ข้อ (อะไรดี, อะไรขวาง, สัปดาห์หน้าจะเปลี่ยนอะไร) — กด Reply ข้อความนั้นแล้วพิมพ์คำตอบ บอทบันทึกเป็น Journal 1 รายการในวันที่ส่งสรุป (ต้องเปิด bot replies); ตั้งที่ Settings → Telegram → Connect (ได้รหัส 6 หลัก ส่งรหัสนั้นหาบอทภายใน 10 นาที แล้วกด Connect อีกครั้ง; คนอื่นที่ทักบอทจะไม่ถูกผูก) — ต้องมี secret `TELEGRAM_BOT_TOKEN` (`src/telegram.js`, `migrations/0013_telegram.sql`); **แยกห้อง**: ใส่ secret `TELEGRAM_ROOMS` แล้วแต่ละประเภทไปคนละ topic ในกลุ่มเดียว ไม่ใส่ = แชตส่วนตัวเหมือนเดิม ([docs/telegram-rooms.md](docs/telegram-rooms.md)) |
| ข่าวรายวัน (Telegram) | ไม่ใช้ Notion แล้ว (30 พ.ย. 2026): งานรายวันเขียนข่าวลง Google Doc **"News Digest"** → Apps Script `tools/google/news-digest-push.gs` ("Life OS - News Push", ทุกชั่วโมง) ส่งข่าวของวันนั้นไป `POST /api/news-push` ด้วย `NEWS_PUSH_TOKEN` (ส่งข่าวได้อย่างเดียว) → **บอทตัวเดียวกัน** (`TELEGRAM_BOT_TOKEN`) ส่งหัวข่าว + ลิงก์ Doc ตั้งแต่ 07:00 วันละครั้ง (`news:<วัน>` ใน `notify_log`). เข้าห้อง `news` ถ้าตั้ง `TELEGRAM_ROOMS` แล้ว. ขั้นตอน + prompt: [docs/news.md](docs/news.md) (`src/news.js`) |
| Telegram (รับเข้า) | Settings → "Turn on bot replies": ส่ง `lunch 65` / รูปสลิป / `balance 56.61` หาบอท — รายการที่ชัดบันทึกทันทีพร้อมปุ่ม Undo (1 ชม.), รายการไม่ชัดรอ Save/Discard, ยอดเงินต้องกดเลือกบัญชีเสมอ; ฟังเฉพาะแชตที่ผูกไว้, เช็ก secret header (`src/telegram-bot.js`); คำสั่ง `/today` `/week` `/money` ดูสรุป/ยอดได้ทันที, `/tasks` กดติ๊กงานเสร็จ, `/inbox` จัดโน้ต (→ Task / Sorted / Delete) |
| Money now | หน้า Money และ Today แสดงยอดรวมของยอดบัญชีที่บันทึกล่าสุด (ไม่ใช่รับ−จ่าย) |
| จดเร็วจากปุ่มลัด | `POST /api/quick-note` + `QUICK_NOTE_TOKEN` → ลง Quick Inbox; token ทำได้แค่เพิ่มโน้ต — Android: HTTP Shortcuts, iPad/iPhone: Shortcuts (`docs/shortcuts.md`) |
| สถานะระบบ | Settings → **System status**: เช็กว่า Life OS (D1), Study OS reader (`/health`), cloud sync ของ Study OS (`/digest` ผ่าน Progress Worker), เว็บ Study OS, Telegram (สรุปล่าสุด) และ Google sync (อัปเดตล่าสุด) ยังตอบอยู่ — อ่านอย่างเดียว GET เท่านั้น (`GET /api/status`, `src/status.js`); cron เช็กทุกชั่วโมงที่นาที :45 (07:45–22:45) และส่ง Telegram "🩺 System check" ตัวละครั้งต่อวันเมื่อมีส่วนที่ล่ม |
| Google Calendar + Gmail | Apps Script ในบัญชี Google ของคุณส่งนัด 7 วันและ ผู้ส่ง+หัวเรื่อง อีเมลที่ยังไม่อ่าน (ไม่ส่งเนื้อหา) ทุก 15 นาที → การ์ด "Calendar and mail" ใน Today, สรุป AI และ Telegram; ไม่ต้อง OAuth — `GOOGLE_SYNC_TOKEN`, `tools/google/life-os-google-sync.gs`, `docs/google.md`; **วันสอบ → Google Calendar** (ปิดไว้ก่อน `EXAMS_TO_CALENDAR = false`): คำตอบของ `/api/google-sync` มีวันสอบที่ยังไม่ถึงจาก Study OS แล้วสคริปต์คัดลอกลงปฏิทินของมันเอง "Study OS exams" แบบไม่ซ้ำ (แท็ก key ต่อวิชา) ไม่แตะปฏิทินอื่น |
| Google Classroom (ไม่ผ่าน Notion) | Apps Script `tools/google/classroom-course-sync.gs` ในบัญชีมหาวิทยาลัย (เมื่อมีเมลจาก Classroom และทุก 5 นาที) ส่งรายการงานที่ยังไม่ได้ส่ง (ชื่อ วิชา วันส่ง ลิงก์) ไป `POST /api/classroom-sync` → Today แสดงป้าย "Classroom" (อ่านอย่างเดียว); งานที่ส่งแล้ว/หายไปจะปิดเอง; push ว่างตอนมีงานเปิด ≥3 ถูกปฏิเสธ (กันสคริปต์เสียสิทธิ์); ระหว่างที่ push ทำงาน (ภายใน 26 ชม.) งานใน Notion ที่ `task_source = Google Classroom` ถูกซ่อนไม่ให้ซ้ำ — secret `CLASSROOM_SYNC_TOKEN` + Script properties `LIFE_OS_URL`, `CLASSROOM_SYNC_TOKEN` (`src/classroom.js`) |
| Clips OS (สวิตช์ ปิดไว้) | คลิปย้ายไปแอป Clips OS ได้ด้วยสวิตช์เดียว `CLIPS_OS = "on"` + service binding `CLIPS` + secret `CLIPS_SERVICE_TOKEN`: บอทเก็บลิงก์วิดีโอเป็นคลิป, Today/สรุป/Gemini อ่านจาก Clips OS, `/api/clips` ตอบ 410; ตาราง clips เดิมไม่แตะ (`docs/clips-os.md`, `src/clipsos.js`) |

Secrets เพิ่มเติม (ทั้งหมดไม่บังคับ; ตั้งใน GitHub แล้วรัน deploy): `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ROOMS`, `QUICK_NOTE_TOKEN`, `GOOGLE_SYNC_TOKEN`, `CLASSROOM_SYNC_TOKEN`, `STUDY_OS_TOKEN`, `MONEY_SERVICE_TOKEN` (สวิตช์ Money OS ปิดอยู่จนกว่าจะเปิด: [docs/money-os.md](docs/money-os.md)) — ตรวจรูปแบบใน `deploy.yml` ก่อน `wrangler secret put`. ตารางใหม่: `0013_telegram.sql`, `0014_google_feed.sql`, `0015_digest_cache.sql` (เพิ่มอย่างเดียว; สรุป AI เก็บไว้ใช้ซ้ำ 30 นาที ปุ่ม Refresh เขียนใหม่)

## ทดสอบในเครื่อง

```bash
npm install
npm test                      # unit + integration
npm run db:migrate:local
npm run dev                   # http://localhost:8787 (โหมด dev ใช้ได้เฉพาะ localhost)
```

`.dev.vars` (ไม่ commit): `AUTH_MODE=dev`, `DEV_EMAIL=...`, `EXTRACT_MODE=rules` (ตัวแยกข้อความแบบกฎสำหรับทดสอบเท่านั้น ไม่ใช่ AI)

## ตั้งค่าครั้งแรก (ทำจาก iPad ได้ ประมาณ 15 นาที)

1. **GitHub:** สร้าง repo ใหม่ชื่อ `personal-life-os` แบบ **Private** ว่างๆ (ไม่ต้องติ๊ก README)
2. **Cloudflare API token:** dash.cloudflare.com → My Profile → API Tokens → Create Token → template **Edit Cloudflare Workers** → เพิ่มสิทธิ์ **Account · D1 · Edit** → จำกัดเฉพาะบัญชีของคุณ → คัดลอก token
   และคัดลอก **Account ID** (หน้า Workers & Pages ด้านขวา)
3. **Claude API key:** console.anthropic.com → API Keys → สร้าง key ใหม่ และตั้ง **Spend limit** รายเดือนใน Billing
4. **ใส่ Secrets ใน GitHub:** repo → Settings → Secrets and variables → Actions → *New repository secret*
   - `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `ANTHROPIC_API_KEY`
5. **Deploy ครั้งแรก:** Actions → Test and Deploy → Run workflow
   ได้ URL `https://personal-life-os.<subdomain>.workers.dev` — ตอนนี้ API จะตอบ 503 ทุกคำขอ (ปลอดภัย เพราะยังไม่ได้ตั้ง Login)
6. **ตั้งรหัสผ่านของแอป (แบบไม่ต้องใช้บัตร):** Secrets → `APP_PASSPHRASE` อย่างน้อย 12 ตัวอักษร → Run workflow
   - ปุ่ม Sign in with Google (ไม่บังคับ): Secret `GOOGLE_ALLOWED_EMAIL` + เพิ่มที่อยู่เว็บใน Google OAuth client ช่อง Authorized JavaScript origins แล้ว Run workflow อีกรอบ
   (ทางเลือก) **Cloudflare Access:** Workers & Pages → personal-life-os → Settings → Domains & Routes → workers.dev → เปิด **Cloudflare Access**
   ตั้ง policy ให้เข้าได้เฉพาะอีเมลของคุณ แล้วคัดลอก **AUD tag** และ **team domain** (`<team>.cloudflareaccess.com`)
7. **ใส่ Variables ใน GitHub:** แท็บ *Variables* → `ALLOWED_EMAIL`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` → Run workflow อีกครั้ง
8. เปิด URL บนมือถือ → Share → **Add to Home Screen**

## กฎความปลอดภัยที่โค้ดบังคับ

- ทุก query กรองด้วยอีเมลผู้ใช้; ไม่มี Access JWT ที่ถูกต้อง → ปฏิเสธ
- ส่งข้อความเดิมซ้ำ (idempotency key) → ไม่สร้างรายการซ้ำ
- จะแสดง "บันทึกแล้ว" ก็ต่อเมื่ออ่านข้อมูลกลับจาก D1 ได้
- รายจ่าย ≥ 1,000 บาท, รายรับ, นัดที่ใช้เวลาจบอัตโนมัติ/ชนนัดล็อก, รายการที่อาจซ้ำ → ต้องยืนยัน
- ลบ / แก้นัดล็อก / คำสั่งจากไฟล์ / โอนเงิน → ทำไม่ได้หรือต้องอนุมัติชัดเจน
- Emergency Stop ในหน้าตั้งค่า → ทุกอย่างต้องกดยืนยัน
- สำรอง/กู้คืน: D1 Time Travel (บันทึกจุดกู้คืนก่อน migrate ทุกครั้ง) + ปุ่มดาวน์โหลดข้อมูลทั้งหมด (JSON)

## Gemini (read-only)

Gemini can read your data and the app's code through Google Drive Docs, the same way as Study OS. Setup: [docs/gemini.md](docs/gemini.md).

App icon: Fluent Emoji 3D (Microsoft, MIT License) https://github.com/microsoft/fluentui-emoji
