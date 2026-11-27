#!/usr/bin/env python3
"""Life OS bank notifications (Android, Termux + Termux:API).

Reads the notifications currently shown on the phone (termux-notification-list), keeps only known
Thai bank / e-wallet apps, removes balances and account numbers, and sends each one ONCE to
Life OS /api/quick-add, which turns it into one income/expense row (rules, no AI).

Nothing here contains a secret. The token is asked for by `setup` and kept only in
~/.config/lifeos-bank/config.json (readable by Termux only).

Commands:
  setup   ask for the Life OS address and the QUICK_ADD_TOKEN, save them on this phone
  test    check the address and token (sends a fake OTP notification that Life OS ignores; saves nothing)
  scan    list which apps have notifications now (package names only, no text) — to find your bank's name
  once    send new bank notifications one time
  run     keep checking every 60 seconds (keeps the phone awake for Termux only)
  log     show the last 30 results
  apps    show the apps that are watched
"""
import datetime
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

HOME = os.path.expanduser("~/.config/lifeos-bank")
CONFIG = os.path.join(HOME, "config.json")
SENT = os.path.join(HOME, "sent.txt")
LOG = os.path.join(HOME, "log.txt")
EXTRA_APPS = os.path.join(HOME, "apps.txt")
DEFAULT_URL = "https://personal-life-os.kasidit09022550.workers.dev"
INTERVAL = 60
KEEP_KEYS = 3000

# Android package -> label. Best-known package names, NOT checked on a real phone yet.
# If your bank is missing, run `scan`, then add its package name (one per line) to ~/.config/lifeos-bank/apps.txt
APPS = {
    "com.kasikorn.retail.mbanking.wap": "K PLUS",
    "com.scb.phone": "SCB EASY",
    "ktbcs.netbank": "Krungthai NEXT",
    "com.bbl.mobilebanking": "Bangkok Bank",
    "com.TMBTOUCH.PRODUCTION": "ttb touch",
    "com.krungsri.kma": "Krungsri",
    "th.co.truemoney.wallet": "TrueMoney",
}

NUM = r"\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?"
CUR = r"บาท|THB|฿|baht"
BALANCE_RE = re.compile(
    r"(?:ยอด(?:เงิน)?คงเหลือ|คงเหลือ|ยอด(?:เงิน)?ที่ใช้ได้|เงินในบัญชี|available\s*balance|avail(?:able)?\.?\s*bal\w*|balance|bal\.?)"
    r"\s*(?:[:：=]|คือ|เป็น)?\s*(?:" + CUR + r")?\s*(?:" + NUM + r")\s*(?:" + CUR + r")?", re.I)
ACCOUNT_RE = re.compile(r"(?:บัญชี|บ/ช|a/c|acct?\.?|account)\s*(?:no\.?|เลขที่)?\s*[:：]?\s*[\dxX*•\-]{3,}", re.I)
MASKED_RE = re.compile(r"[xX*•]+[\dxX*•\-]*\d[\dxX*•\-]*")
LONGNUM_RE = re.compile(r"(?<![\d.,])\d[\d\- ]{7,}\d(?![\d.,])")


def redact(s):
    """Same rules as src/banknotify.js redact(): no balances, account numbers or long digit runs leave the phone."""
    s = BALANCE_RE.sub(" ", str(s or ""))
    s = ACCOUNT_RE.sub(" ", s)
    s = MASKED_RE.sub(" ", s)
    s = LONGNUM_RE.sub(lambda m: " " if len(re.sub(r"\D", "", m.group(0))) >= 8 else m.group(0), s)
    return re.sub(r"\s+", " ", s).strip()


def note(msg):
    print(msg, flush=True)


def load_config():
    try:
        with open(CONFIG, encoding="utf-8") as f:
            c = json.load(f)
        if c.get("url") and c.get("token"):
            return c
    except (OSError, ValueError):
        pass
    note("ยังไม่ได้ตั้งค่า พิมพ์: lifeos-bank setup")
    sys.exit(2)


def watched_apps():
    apps = dict(APPS)
    try:
        with open(EXTRA_APPS, encoding="utf-8") as f:
            for line in f:
                p = line.split("#")[0].strip()
                if re.fullmatch(r"[A-Za-z0-9_.]{3,120}", p):
                    apps.setdefault(p, p.split(".")[-1])
    except OSError:
        pass
    return apps


def read_notifications():
    try:
        out = subprocess.run(["termux-notification-list"], capture_output=True, text=True, timeout=30).stdout
    except FileNotFoundError:
        note("ไม่พบ termux-notification-list: ติดตั้ง Termux:API (แอป) และพิมพ์ pkg install termux-api")
        sys.exit(3)
    except subprocess.TimeoutExpired:
        note("termux-notification-list ไม่ตอบ: เปิดสิทธิ์ Notification access ให้ Termux:API แล้วลองใหม่")
        return []
    try:
        data = json.loads(out or "[]")
    except ValueError:
        note("อ่านแจ้งเตือนไม่ได้: เปิดสิทธิ์ Notification access ให้ Termux:API")
        return []
    return data if isinstance(data, list) else []


def posted_at(when):
    """termux gives 'yyyy-MM-dd HH:mm:ss' in phone time (older versions: epoch ms). Returns ISO with offset."""
    try:
        if isinstance(when, (int, float)) or str(when).isdigit():
            return datetime.datetime.fromtimestamp(int(when) / 1000).astimezone().isoformat(timespec="seconds")
        return datetime.datetime.strptime(str(when), "%Y-%m-%d %H:%M:%S").astimezone().isoformat(timespec="seconds")
    except (ValueError, OverflowError, OSError):
        return datetime.datetime.now().astimezone().isoformat(timespec="seconds")


def items_from(n, apps):
    """One notification may hold several lines (inbox style); each line is its own item."""
    pkg = str(n.get("packageName") or "")
    if pkg not in apps:
        return []
    title = str(n.get("title") or "")
    when = posted_at(n.get("when"))
    lines = [str(x) for x in (n.get("lines") or []) if str(x).strip()]
    out = []
    if lines:
        for ln in lines:  # a line keeps its key when the group summary is updated later the same day
            out.append((f"{pkg}|{title}|{ln}|{when[:10]}", pkg, title, ln, when))
    else:
        out.append((f"{pkg}|{title}|{n.get('content') or ''}|{n.get('when')}", pkg, title, str(n.get("content") or ""), when))
    return [
        {"key": hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32], "app": p, "title": redact(t)[:200], "text": redact(x)[:300], "posted_at": w}
        for raw, p, t, x, w in out if x.strip() or t.strip()
    ]


def sent_keys():
    try:
        with open(SENT, encoding="utf-8") as f:
            return [x.strip() for x in f if x.strip()]
    except OSError:
        return []


def remember(keys):
    os.makedirs(HOME, exist_ok=True)
    with open(SENT + ".tmp", "w", encoding="utf-8") as f:
        f.write("\n".join(keys[-KEEP_KEYS:]) + "\n")
    os.replace(SENT + ".tmp", SENT)


def log(line):
    os.makedirs(HOME, exist_ok=True)
    stamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
    try:
        with open(LOG, encoding="utf-8") as f:
            old = f.read().splitlines()[-199:]
    except OSError:
        old = []
    with open(LOG, "w", encoding="utf-8") as f:
        f.write("\n".join(old + [f"{stamp} {line}"]) + "\n")


def send(cfg, item):
    """Returns (http status or 0 for network error, response dict)."""
    req = urllib.request.Request(
        cfg["url"].rstrip("/") + "/api/quick-add",
        data=json.dumps({"notification": item}, ensure_ascii=False).encode("utf-8"),
        headers={"content-type": "application/json", "authorization": "Bearer " + cfg["token"], "user-agent": "lifeos-bank/1"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            return r.status, json.loads(r.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as e:
        try:
            body = json.loads(e.read().decode("utf-8") or "{}")
        except ValueError:
            body = {}
        return e.code, body
    except (urllib.error.URLError, OSError, ValueError):
        return 0, {}


def once(cfg):
    apps = watched_apps()
    keys = sent_keys()
    done = set(keys)
    new = 0
    for n in read_notifications():
        for item in items_from(n, apps):
            if item["key"] in done:
                continue
            code, body = send(cfg, item)
            label = apps.get(item["app"], item["app"])
            if code in (401, 403):
                note("❌ token ผิด: พิมพ์ lifeos-bank setup ใส่ token ใหม่")
                log(f"{label}: token ผิด (401)")
                return False
            if code == 503:
                note("❌ Life OS ยังไม่ได้ตั้ง QUICK_ADD_TOKEN (ต้อง deploy ก่อน)")
                return False
            if code == 0 or code >= 500 or code == 429:
                log(f"{label}: ส่งไม่ได้ ({code or 'no internet'}) จะลองใหม่รอบหน้า")
                continue  # not remembered → tried again next round
            done.add(item["key"])
            keys.append(item["key"])
            new += 1
            status = body.get("status") or body.get("error") or str(code)
            log(f"{label}: {status} {body.get('message', '')}".strip())
    if new:
        remember(keys)
    return True


def cmd_setup():
    os.makedirs(HOME, exist_ok=True)
    try:
        old = json.load(open(CONFIG, encoding="utf-8"))
    except (OSError, ValueError):
        old = {}
    url = input(f"ที่อยู่ Life OS [{old.get('url') or DEFAULT_URL}]: ").strip() or old.get("url") or DEFAULT_URL
    token = input("QUICK_ADD_TOKEN (วางแล้วกด Enter, เว้นว่าง = ใช้อันเดิม): ").strip() or old.get("token", "")
    if not re.fullmatch(r"[A-Za-z0-9_-]{32,200}", token or ""):
        note("token ต้องยาว 32+ ตัว (ตัวอักษร ตัวเลข - _) ลองใหม่")
        sys.exit(1)
    fd = os.open(CONFIG, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump({"url": url.rstrip("/"), "token": token}, f)
    os.chmod(CONFIG, 0o600)
    note("✅ บันทึกแล้ว (เก็บในเครื่องนี้เท่านั้น) ต่อไปพิมพ์: lifeos-bank test")


def cmd_test():
    cfg = load_config()
    item = {"key": hashlib.sha256(str(time.time()).encode()).hexdigest()[:32], "app": "lifeos.test", "title": "Test",
            "text": "รหัส OTP คือ 000000 (ทดสอบจาก lifeos-bank)", "posted_at": posted_at(None)}
    code, body = send(cfg, item)
    if code == 200 and body.get("status") == "ignored":
        note("✅ ต่อ Life OS ได้ token ถูกต้อง (ทดสอบนี้ไม่บันทึกอะไร)")
    elif code in (401, 403):
        note("❌ token ผิด: พิมพ์ lifeos-bank setup ใหม่")
    elif code == 503:
        note("❌ Life OS ยังไม่ได้ตั้ง QUICK_ADD_TOKEN หรือยังไม่ได้ deploy")
    elif code == 0:
        note("❌ ต่ออินเทอร์เน็ต/ที่อยู่ไม่ได้ ตรวจที่อยู่ Life OS")
    else:
        note(f"❌ ได้ {code}: {body.get('message', '')} (เวอร์ชัน Life OS อาจยังไม่มีฟีเจอร์นี้)")
    n = read_notifications()
    note(f"อ่านแจ้งเตือนได้ {len(n)} รายการ" if n else "⚠️ อ่านแจ้งเตือนไม่ได้/ไม่มีเลย: ตรวจสิทธิ์ Notification access ของ Termux:API")


def cmd_scan():
    apps = watched_apps()
    seen = {}
    for n in read_notifications():
        p = str(n.get("packageName") or "?")
        seen[p] = seen.get(p, 0) + 1
    if not seen:
        note("ไม่มีแจ้งเตือน (หรือยังไม่ให้สิทธิ์ Notification access)")
    for p, c in sorted(seen.items()):
        note(f"{'✅ ดูอยู่ ' if p in apps else '   '}{p}  ({c})")
    note(f"ถ้าธนาคารของคุณไม่มี ✅ ให้เพิ่มชื่อแพ็กเกจลงไฟล์: {EXTRA_APPS}")


def cmd_run():
    cfg = load_config()
    subprocess.run(["termux-wake-lock"], capture_output=True)
    note(f"กำลังดูแจ้งเตือนธนาคารทุก {INTERVAL} วินาที (ปิด: กด Ctrl+C หรือปิด Termux)")
    while True:
        if not once(cfg):
            time.sleep(600)  # wrong token / not deployed: don't hammer, check again later
        time.sleep(INTERVAL)


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else "help"
    if cmd == "setup":
        cmd_setup()
    elif cmd == "test":
        cmd_test()
    elif cmd == "scan":
        cmd_scan()
    elif cmd == "once":
        once(load_config())
    elif cmd == "run":
        cmd_run()
    elif cmd == "log":
        try:
            print("\n".join(open(LOG, encoding="utf-8").read().splitlines()[-30:]))
        except OSError:
            note("ยังไม่มีบันทึก")
    elif cmd == "apps":
        for p, label in watched_apps().items():
            note(f"{label:16} {p}")
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
