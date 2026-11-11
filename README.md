# Personal Life OS — Phase 1 (First Working Loop)

**Capture → Organize → Plan → Track**: พิมพ์บอก AI ครั้งเดียว ระบบแยกเป็นรายจ่าย / นัดหมาย / งาน / ไอเดีย บันทึกเฉพาะสิ่งที่ปลอดภัย ที่เหลือรอคุณยืนยัน แล้วแสดงบนหน้า Today

| ส่วน | เทคโนโลยี | ไฟล์ |
| --- | --- | --- |
| หน้าแอป (PWA) | HTML/CSS/JS ไม่มี framework | `public/` |
| API | Cloudflare Worker | `src/worker.js` |
| ฐานข้อมูล | Cloudflare D1 (SQLite), เงินเก็บเป็นสตางค์ | `migrations/0001_init.sql` |
| AI | Cloudflare Workers AI (ฟรีตามโควตารายวัน) — สลับเป็น Claude/OpenAI ได้ด้วย `AI_PROVIDER`; AI แปลภาษาเท่านั้น วันที่ สิทธิ์ การบันทึก ทำในโค้ด | `src/extract.js`, `src/core/` |
| Login | Cloudflare Access + Worker ตรวจ JWT ซ้ำ (ปิดไว้ก่อนถ้าตั้งค่าไม่ครบ) | `src/auth.js` |
| Deploy | GitHub Actions: test → D1 migrate → deploy → smoke test | `.github/workflows/deploy.yml` |

## ทดสอบในเครื่อง

```bash
npm install
npm test                      # unit + integration (34 tests)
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
