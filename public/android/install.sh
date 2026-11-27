#!/data/data/com.termux/files/usr/bin/bash
# Life OS bank notifications: one-time install inside Termux (Android). No secrets in this file.
# Run in Termux:  curl -fsSL https://personal-life-os.kasidit09022550.workers.dev/android/install.sh | bash
set -e
BASE="${LIFEOS_URL:-https://personal-life-os.kasidit09022550.workers.dev}"
echo "== ติดตั้งโปรแกรมที่ต้องใช้ (python, termux-api) =="
pkg update -y >/dev/null 2>&1 || true
pkg install -y python termux-api
mkdir -p "$HOME/bin" "$HOME/.config/lifeos-bank"
echo "== ดาวน์โหลดสคริปต์ =="
curl -fsSL "$BASE/android/lifeos-bank.py" -o "$HOME/bin/lifeos-bank.py.new"
head -1 "$HOME/bin/lifeos-bank.py.new" | grep -q python3 || { echo "ดาวน์โหลดไม่สำเร็จ (Life OS เวอร์ชันนี้อาจยังไม่ได้ deploy)"; rm -f "$HOME/bin/lifeos-bank.py.new"; exit 1; }
mv "$HOME/bin/lifeos-bank.py.new" "$HOME/bin/lifeos-bank.py"
printf '#!/data/data/com.termux/files/usr/bin/sh\nexec python3 "$HOME/bin/lifeos-bank.py" "$@"\n' > "$HOME/bin/lifeos-bank"
chmod 700 "$HOME/bin/lifeos-bank" "$HOME/bin/lifeos-bank.py"
grep -q 'HOME/bin' "$HOME/.bashrc" 2>/dev/null || echo 'export PATH="$HOME/bin:$PATH"' >> "$HOME/.bashrc"
# Start automatically after the phone restarts (works only if the Termux:Boot app is installed and opened once).
mkdir -p "$HOME/.termux/boot"
printf '#!/data/data/com.termux/files/usr/bin/sh\ntermux-wake-lock\nexec python3 "$HOME/bin/lifeos-bank.py" run >/dev/null 2>&1\n' > "$HOME/.termux/boot/lifeos-bank"
chmod 700 "$HOME/.termux/boot/lifeos-bank"
echo
echo "✅ ติดตั้งเสร็จ ขั้นต่อไป: ปิดแล้วเปิด Termux ใหม่ แล้วพิมพ์  lifeos-bank setup"
