# iPhone Shortcut: one-tap note to the Life OS Inbox

The Shortcut sends one line of text to `POST /api/quick-note`. It lands in **Plan › Quick Inbox**.
The token can only add notes. It cannot read your data and it is not your login.

## One-time setup
1. Make a long random token (40+ letters/digits, e.g. generate it in Bitwarden). Keep it private.
2. GitHub → personal-life-os → Settings → Secrets → Actions → new secret `QUICK_NOTE_TOKEN` = that token.
3. Run **Test and Deploy** with `deploy_production` ticked.

## Build the Shortcut (iPhone/iPad, Shortcuts app)
1. New Shortcut, name it **Life OS note**.
2. Add **Ask for Input** (type: Text, prompt: "Note?"). To dictate instead, add **Dictate Text** first.
3. Add **Get Contents of URL**
   - URL: `https://personal-life-os.kasidit09022550.workers.dev/api/quick-note`
   - Method: **POST**
   - Headers: `Authorization` = `Bearer <your token>`
   - Request Body: **JSON**, one field: `text` (Text) = *Provided Input* from step 2
4. (Optional) Add **Show Notification** with the result so you see "ok".
5. Add it to the Home Screen, the Lock Screen (iOS 16+ widget) or the Action Button (iPhone 15 Pro).

## Share sheet
In the Shortcut details turn on **Show in Share Sheet** and accept **Text** and **URLs**. Then use the
share input instead of Ask for Input.

## Check it works
```bash
curl -X POST https://personal-life-os.kasidit09022550.workers.dev/api/quick-note \
  -H "Authorization: Bearer $QUICK_NOTE_TOKEN" -H "content-type: application/json" \
  -d '{"text":"test note"}'
# → {"ok":true,"id":"ibx_..."}
```
Errors: `401` wrong token, `503` secret not deployed yet, `400` empty text, `409` inbox full (500).
If the token leaks: change the GitHub secret, deploy, and update the Shortcut.
