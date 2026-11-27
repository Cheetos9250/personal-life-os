# พิมพ์รายรับรายจ่ายบรรทัดเดียว โดยไม่ต้องเปิดแอป

กดไอคอน/วิดเจ็ตบนหน้าจอหลัก → ช่องข้อความเด้งขึ้น → พิมพ์ เช่น `กาแฟ 65` → ขึ้นแจ้งเตือน "✅ Saved: Expense ฿65 · Food" พร้อมบันทึกจริงแล้ว
ใช้ตัวอ่านข้อความและกฎเดียวกับ Telegram bot และแอป (หมวดอัตโนมัติ, กันซ้ำ, รายการไม่ชัดเจนจะรอให้กดยืนยันในแอป ไม่เดา)

## ตัวอย่างที่พิมพ์ได้
`กาแฟ 65` · `ข้าว 80 เมื่อวาน` · `+500 ค่าขนม` · `เงินเดือน +12000` · `coffee 65` · `taxi 90`
(AI อ่านได้หลายรูปแบบ; ถ้า AI ล่ม ระบบสำรองอ่านได้เฉพาะรูปแบบ "รายการ ตัวเลข" แล้วจะรอยืนยันในแอป)
ยอดคงเหลือ ("เหลือเงิน 1000") ไม่นับเป็นรายรับ/รายจ่าย ระบบจะบอกให้ไปบันทึกในแอปหรือ Telegram

## คูปอง / วอเชอร์ในแอป (Shopee, TikTok, Lazada) และโค้ดส่วนลด
พิมพ์ช่องเดียวกันได้เลย ระบบแยกเองว่าเป็นคูปองไม่ใช่รายจ่าย แล้วเก็บที่ Money › Discount codes:
`voucher shopee ส่งฟรี ลด 40 หมด 30/11` · `คูปอง tiktok ลด 10% ขั้นต่ำ 200 หมด 5/12` · `code SAVE10 lazada 10% off`
- ขึ้นต้นด้วย `voucher` / `coupon` / `code` / `โค้ด` / `คูปอง` / `วอเชอร์` = บอกชัดว่าเป็นคูปอง (อ่านไม่ออกจะตอบ 422 ไม่เดา และไม่บันทึกเป็นรายจ่าย)
- ไม่มีคำขึ้นต้นก็ได้ ถ้าบรรทัดนั้นมีชื่อแอป + ส่วนลด + วันหมดอายุ (หรือคำว่า voucher/คูปอง) ส่วน `กาแฟ 65`, `shopee 250` ยังเป็นรายจ่ายตามเดิม
- ส่งซ้ำอันเดิม = ข้าม (ไม่ซ้ำ) · Undo: ส่ง `{"undo":"<undo_id>"}` ลบได้เฉพาะที่เพิ่งเพิ่มอัตโนมัติ (ที่แก้เองในแอปแล้วจะลบจากที่นี่ไม่ได้)
- token ตัวนี้ยังทำได้แค่ "เพิ่ม" (รายการเงิน, คูปอง) และ undo ของที่เพิ่งเพิ่ม ไม่อ่านอะไรออกไป คำตอบไม่มีตัวโค้ด
- ผูกคูปองกับ Chances: ทำในแอป (Money › Discount codes › "For chance") — ไม่ผ่านบรรทัดนี้
- ต้องมีตาราง coupons (PR 56/60) deploy แล้ว

## ตั้งค่าครั้งเดียว (ผู้ใช้ทำเอง ห้ามส่ง token ในแชต)
1. สร้าง token สุ่มยาว 40+ ตัว (ตัวอักษร/เลข/`-`/`_`) เช่นจาก Bitwarden เก็บเป็นความลับ **ใช้คนละอันกับ `QUICK_NOTE_TOKEN`** (อันนี้เขียนรายการเงินได้)
2. GitHub → personal-life-os → Settings → Secrets → Actions → secret ใหม่ชื่อ `QUICK_ADD_TOKEN`
3. รัน **Test and Deploy** โดยติ๊ก `deploy_production`

## Samsung (Android): แอป HTTP Shortcuts (ฟรีใน Play Store)
1. ติดตั้ง **HTTP Shortcuts** แล้วกด `+` สร้าง shortcut ใหม่ ตั้งชื่อ **จดเงิน**
2. *Basic Request Settings*: Method **POST**, URL `https://personal-life-os.kasidit09022550.workers.dev/api/quick-add`
3. *Request Headers*: เพิ่ม `Authorization` = `Bearer <token ของคุณ>`
4. *Request Body*: ชนิด **Custom Text**, content type **text/plain** กดปุ่ม `{}` แทรกตัวแปรชนิด **Text** ตั้งเป็น *ask every time* (body คือข้อความล้วน ไม่ต้องเป็น JSON)
5. *Response Handling*: เลือกแสดงผลเป็น **Toast** หรือ Dialog (จะเห็น `message` เช่น "✅ Saved: Expense ฿65 · Food")
6. บันทึก แล้วกดค้างที่ shortcut → **Place on home screen** จะได้ไอคอนที่แตะแล้วมีช่องพิมพ์เด้งขึ้นทันที ไม่ต้องเปิดแอป
7. วิดเจ็ต: หน้าจอหลัก → กดค้าง → Widgets → HTTP Shortcuts. Samsung Edge panel / Good Lock ก็วาง shortcut ได้
8. ถ้าอยากพูดแทนพิมพ์ ใช้ไมค์บนคีย์บอร์ด Samsung ในช่องพิมพ์ได้เลย

## iPad: แอป Shortcuts (ในเครื่อง)
1. เปิด Shortcuts → `+` → ตั้งชื่อ **จดเงิน**
2. เพิ่ม **Ask for Input** (Input Type: Text, Prompt: `รายการ ตัวเลข`) ถ้าอยากพูดแทนพิมพ์ ให้ใส่ **Dictate Text** ก่อน
3. เพิ่ม **Get Contents of URL**
   - URL: `https://personal-life-os.kasidit09022550.workers.dev/api/quick-add`
   - Method: **POST**
   - Headers: `Authorization` = `Bearer <token ของคุณ>`
   - Request Body: **JSON** ใส่ 1 ช่อง `text` (Text) = *Provided Input* จากข้อ 2
4. เพิ่ม **Get Dictionary Value** → Key `message` จาก *Contents of URL*
5. เพิ่ม **Show Notification** แสดงค่า `message`
6. วางไว้ที่ Home Screen (แตะ ⓘ → Add to Home Screen), Dock หรือวิดเจ็ต Shortcuts
7. Undo (ไม่บังคับ): ส่ง `{"undo":"<undo_id>"}` ไปที่ URL เดิมภายใน 1 ชั่วโมง หรือกด Undo ใน Telegram / ลบในแอป

## ทางลัดในแอป (PWA) ที่เปิดช่องพิมพ์ทันที
ติดตั้ง Life OS ลงหน้าจอหลัก (Samsung: Chrome → ⋮ → Add to Home screen / Install app; iPad: Safari → Share → Add to Home Screen). บน Samsung **กดค้างไอคอน Life OS → Quick add** จะเปิดแอปที่ช่องพิมพ์ Quick Capture พร้อมพิมพ์ (ต้องติดตั้งใหม่หรือรอให้ Chrome อัปเดต manifest จึงจะเห็นเมนูนี้). วิธีนี้เปิดแอป แต่ไม่ต้องกดหาช่องพิมพ์

## ทดสอบ
```bash
curl -X POST https://personal-life-os.kasidit09022550.workers.dev/api/quick-add \
  -H "Authorization: Bearer $QUICK_ADD_TOKEN" -H "content-type: application/json" \
  -d '{"text":"coffee 65"}'
# → {"ok":true,"message":"✅ Saved: Expense ฿65 · Food ...","undo_id":"..."}
```
ข้อผิดพลาด: `401` token ผิด, `503` ยังไม่ได้ deploy secret, `400` ข้อความว่าง, `422` หาอะไรบันทึกไม่ได้, `429` ครบโควต้า AI รายวัน
ถ้า token หลุด: เปลี่ยน secret ใน GitHub, deploy, แล้วแก้ใน Shortcut

## Telegram (ทางที่ง่ายที่สุด ใช้ได้ทั้ง Samsung และ iPad ไม่ต้องตั้งค่าเพิ่ม)
ส่งข้อความเดียวกันให้ bot ได้เลย จะตอบ "✅ Saved" พร้อมปุ่ม Undo. ปักแชทไว้บนสุด (Samsung: กดค้างแชท → Add to Home screen) ก็เปิดได้เร็ว
