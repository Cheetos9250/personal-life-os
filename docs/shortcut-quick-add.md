# พิมพ์รายรับรายจ่ายบรรทัดเดียว โดยไม่ต้องเปิดแอป

กดปุ่ม/วิดเจ็ต/แตะหลังเครื่อง → ช่องข้อความเด้งขึ้น → พิมพ์ เช่น `กาแฟ 65` → ขึ้นแจ้งเตือน "✅ Saved: Expense ฿65 · Food" พร้อมบันทึกจริงแล้ว
ใช้ตัวอ่านข้อความและกฎเดียวกับ Telegram bot และแอป (หมวดอัตโนมัติ, กันซ้ำ, รายการไม่ชัดเจนจะรอให้กดยืนยันในแอป ไม่เดา)

## ตัวอย่างที่พิมพ์ได้
`กาแฟ 65` · `ข้าว 80 เมื่อวาน` · `+500 ค่าขนม` · `เงินเดือน +12000` · `coffee 65` · `taxi 90`
(AI อ่านได้หลายรูปแบบ; ถ้า AI ล่ม ระบบสำรองอ่านได้เฉพาะรูปแบบ "รายการ ตัวเลข" แล้วจะรอยืนยันในแอป)
ยอดคงเหลือ ("เหลือเงิน 1000") ไม่นับเป็นรายรับ/รายจ่าย ระบบจะบอกให้ไปบันทึกในแอปหรือ Telegram

## ตั้งค่าครั้งเดียว (ผู้ใช้ทำเอง ห้ามส่ง token ในแชต)
1. สร้าง token สุ่มยาว 40+ ตัว (ตัวอักษร/เลข/`-`/`_`) เช่นจาก Bitwarden เก็บเป็นความลับ **ใช้คนละอันกับ `QUICK_NOTE_TOKEN`** (อันนี้เขียนรายการเงินได้)
2. GitHub → personal-life-os → Settings → Secrets → Actions → secret ใหม่ชื่อ `QUICK_ADD_TOKEN`
3. รัน **Test and Deploy** โดยติ๊ก `deploy_production`

## สร้าง Shortcut บน iPhone/iPad (แอป Shortcuts ในเครื่อง)
1. เปิด Shortcuts → `+` → ตั้งชื่อ **จดเงิน**
2. เพิ่ม **Ask for Input** (Input Type: Text, Prompt: `รายการ ตัวเลข`) ถ้าอยากพูดแทนพิมพ์ ให้ใส่ **Dictate Text** ก่อน
3. เพิ่ม **Get Contents of URL**
   - URL: `https://personal-life-os.kasidit09022550.workers.dev/api/quick-add`
   - Method: **POST**
   - Headers: `Authorization` = `Bearer <token ของคุณ>`
   - Request Body: **JSON** ใส่ 1 ช่อง `text` (Text) = *Provided Input* จากข้อ 2
4. เพิ่ม **Get Dictionary Value** → Key `message` จาก *Contents of URL*
5. เพิ่ม **Show Notification** (หรือ Show Result) แสดงค่า `message`
6. (ไม่บังคับ) ปุ่ม Undo: ค่า `undo_id` ในผลลัพธ์ ส่ง `{"undo":"<undo_id>"}` ไปที่ URL เดิมภายใน 1 ชั่วโมงเพื่อยกเลิก หรือกด Undo ใน Telegram/ลบในแอป

## วางไว้ให้เรียกได้เร็วโดยไม่เปิดแอป
- **Home Screen / วิดเจ็ต:** แตะ ⓘ ใน Shortcut → Add to Home Screen, หรือเพิ่มวิดเจ็ต Shortcuts ขนาดเล็ก
- **Back Tap (iPhone):** Settings → Accessibility → Touch → Back Tap → Double Tap → เลือก Shortcut **จดเงิน**
- **Action Button (iPhone 15 Pro ขึ้นไป):** Settings → Action Button → Shortcut → **จดเงิน**
- **Control Center / Lock Screen (iOS 18+):** เพิ่มปุ่ม Shortcuts ใน Control Center
- **iPad:** วางบน Dock หรือ Home Screen
- **Siri:** พูดว่า "Hey Siri, จดเงิน"

## ทดสอบ
```bash
curl -X POST https://personal-life-os.kasidit09022550.workers.dev/api/quick-add \
  -H "Authorization: Bearer $QUICK_ADD_TOKEN" -H "content-type: application/json" \
  -d '{"text":"coffee 65"}'
# → {"ok":true,"message":"✅ Saved: Expense ฿65 · Food ...","undo_id":"..."}
```
ข้อผิดพลาด: `401` token ผิด, `503` ยังไม่ได้ deploy secret, `400` ข้อความว่าง, `422` หาอะไรบันทึกไม่ได้, `429` ครบโควต้า AI รายวัน
ถ้า token หลุด: เปลี่ยน secret ใน GitHub, deploy, แล้วแก้ใน Shortcut

## Telegram (ไม่ต้องตั้งค่าเพิ่ม)
ส่งข้อความเดียวกันให้ bot ได้เลย จะตอบ "✅ Saved" พร้อมปุ่ม Undo. ปักแชทไว้บนสุดก็เปิดได้เร็ว
