# System status: GitHub Actions (เตือนนาทีฟรีใกล้หมด / รันที่ล้มทันที)

ตัวเลือกเสริม — ไม่ตั้งก็ใช้แอปได้ตามปกติ (การ์ดจะขึ้น "Not set up").

## สิ่งที่เช็ก (GET อย่างเดียว ไม่เขียนอะไรที่ GitHub)
- **รันที่ล้มทันที**: 10 รันล่าสุดของแต่ละ repo (`personal-life-os`, `study-os`) ใน 48 ชม. — รันที่จบเป็น failure/startup_failure ภายใน 20 วินาที (อาการของนาทีฟรีหมด/billing ล็อก) 1 รัน = Late, ≥ 2 รัน = Down (ส่ง Telegram)
- **นาทีฟรีที่ใช้ไป** (ถ้า token อ่าน billing ได้): ≥ 85% = Late และส่ง Telegram เตือน, 100% = Down
- Telegram ส่งตัวละครั้งต่อวัน (เหมือนส่วนอื่นของ System status) ไม่มีชื่อรัน/คอมมิต/ยอดเงินในข้อความ

## ผู้ใช้ต้องทำเอง (ไม่ต้องส่ง token ในแชต)
1. GitHub → Settings → Developer settings → Fine-grained tokens → Generate
   - Repository access: เลือก `personal-life-os` และ `study-os`
   - Repository permissions: **Actions: Read-only** (และ Metadata read-only ที่ติดมาเอง)
   - Account permissions: **Plan: Read-only** (ถ้ามีให้เลือก — ใช้อ่านนาทีที่ใช้ไป; ถ้า token แบบ fine-grained อ่าน billing ไม่ได้ การ์ดจะบอกว่า "token can't read billing" และยังตรวจรันที่ล้มทันทีได้)
2. ใส่เป็น GitHub secret ชื่อ `ACTIONS_STATUS_TOKEN` (ชื่อขึ้นต้น `GITHUB_` ใช้ไม่ได้) แล้วรัน Test and Deploy (deploy_production) หนึ่งครั้ง
3. (ไม่บังคับ) เปลี่ยน repo ที่ตรวจด้วย `STATUS_REPOS` ใน `wrangler.toml` `[vars]` เช่น `"owner/a,owner/b"`

หมายเหตุ: ถ้านาทีฟรีหมด Actions ที่ deploy ก็รันไม่ได้ด้วย — token นี้อยู่ใน Worker ที่ deploy ไปแล้ว จึงยังเตือนได้ต่อหลังจากนั้น
