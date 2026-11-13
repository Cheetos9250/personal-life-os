# Personal Life OS

แอปจัดการชีวิตส่วนตัว: **Capture → Organize → Plan → Track** ช่วยบันทึกรายจ่าย งาน นัดหมาย และไอเดีย พร้อม Today และ Inbox สำหรับตรวจรายการก่อนยืนยัน

โปรเจกต์นี้มี repository และ Cloudflare resources อยู่แล้ว ไม่ต้องสร้างใหม่ อ่าน [PROJECT.md](PROJECT.md), [PROGRESS.md](PROGRESS.md) และ [NEXT_STEPS.md](NEXT_STEPS.md) ก่อนพัฒนาต่อ เอกสารสถานะยังอยู่ใน PR #13 จนกว่าจะได้รับอนุญาตให้ Merge

## Development

ใช้ Node.js 22+ (ชุดทดสอบใช้ `node:sqlite`) และ Python 3 สำหรับตรวจ migrations/recovery:

```bash
npm ci
npm test
python3 -B scripts/check-migrations.py
python3 -B scripts/check-staging-recovery.py
node scripts/staging-preflight.mjs --fixture
```

ชุดทดสอบใช้ข้อมูลจำลองและ SQLite แยกในเครื่อง ไม่ใช่ฐานข้อมูล Production ดู [docs/BROWSER_E2E.md](docs/BROWSER_E2E.md) สำหรับ Chromium/WebKit และ workflow ที่เตรียม local Worker/D1 ชั่วคราว

## Source structure

| ส่วน | ไฟล์ |
| --- | --- |
| PWA / Today / Inbox / Finance | `public/` |
| Worker API | `src/worker.js` |
| AI extraction และ fallback | `src/extract.js` |
| วันที่ validation permission และ capture pipeline | `src/core/` |
| Auth / revocable sessions | `src/auth.js`, `src/session.js` |
| Persistence / manual balance snapshots | `src/store.js`, `src/accounts.js` |
| Read-only Notion integration | `src/notion.js` |
| D1 schema | `migrations/` |

รายละเอียดขอบเขตข้อมูลอยู่ใน [ARCHITECTURE.md](ARCHITECTURE.md) PR #16 มี Study Hub สำหรับเปิด Study OS/VocaBloom และดูงานเรียนจาก Notion (ยังไม่ Merge/Deploy); My Life/Progress ยังเป็น placeholder; routine/study capture ยังเก็บเป็นโน้ต และยังไม่มีระบบแจ้งเตือนครบวงจร

## Release

CI ผ่านไม่ได้หมายความว่า Deploy แล้ว การ Deploy Production ต้องสั่ง manual บน `main` พร้อม `deploy_production=true`, ตรวจ prerequisites และได้รับอนุญาตแยกต่างหาก อ่าน [Production deployment runbook](docs/PRODUCTION_DEPLOY_RUNBOOK.md) ก่อนดำเนินการ

ห้าม Merge, Deploy Production, เปลี่ยนข้อมูล/โครงสร้างฐานข้อมูลจริง, Restore หรือเปลี่ยน Secrets โดยไม่ได้รับอนุญาต ห้ามใส่รหัสผ่าน token หรือข้อมูลส่วนตัวลงเอกสารและ logs

ยอดเงินคงเหลือแยกจากรายรับรายจ่ายและต้องเลือกบัญชี/ยืนยันเอง การทดสอบ Time Travel ต้องใช้ฐานข้อมูล disposable ที่ได้รับอนุญาต การมี bookmark ไม่ใช่หลักฐานว่ามี independent backup หรือกู้คืนสำเร็จ
