# One-tap note to the Life OS Inbox (Android, iPhone/iPad)

A shortcut app on your phone or tablet sends one line of text to `POST /api/quick-note`. It lands in **Plan › Quick Inbox**.
The token can only add notes. It cannot read your data and it is not your login.

## One-time setup
1. Make a long random token (40+ letters/digits, e.g. generate it in Bitwarden). Keep it private.
2. GitHub → personal-life-os → Settings → Secrets → Actions → new secret `QUICK_NOTE_TOKEN` = that token.
3. Run **Test and Deploy** with `deploy_production` ticked.

## Samsung / Android: HTTP Shortcuts app (free)
Install **HTTP Shortcuts** from the Play Store, then:
1. Create a new shortcut (the + button), name it **Life OS note**.
2. *Basic Request Settings*: Method **POST**, URL `https://personal-life-os.kasidit09022550.workers.dev/api/quick-note`.
3. *Request Headers*: add `Authorization` = `Bearer <your token>`.
4. *Request Body*: type **Custom Text**, content type **text/plain**. Insert a variable here (the `{}` button) of type **Text**, set to *ask every time*. (The body is just the note, no JSON needed.)
5. Save, then long-press the shortcut → *Place on home screen* to get a one-tap icon. Samsung's Edge panel and Good Lock can also hold it.
6. Optional: in the shortcut's settings turn on *Accept shared text* to use it from the Share menu.

## iPad / iPhone: Shortcuts app
The iPad has the Shortcuts app built in.
1. New Shortcut, name it **Life OS note**.
2. Add **Ask for Input** (type: Text, prompt: "Note?"). To dictate instead, add **Dictate Text** first.
3. Add **Get Contents of URL**
   - URL: `https://personal-life-os.kasidit09022550.workers.dev/api/quick-note`
   - Method: **POST**
   - Headers: `Authorization` = `Bearer <your token>`
   - Request Body: **JSON**, one field: `text` (Text) = *Provided Input* from step 2
4. (Optional) Add **Show Notification** with the result so you see "ok".
5. Add it to the Home Screen or the Dock/widgets on iPad.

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

## Simplest option on any device
The Telegram bot already takes notes and slips: pin its chat (Android: long-press the chat → *Add to Home screen*). Notes sent there go through the normal save rules with Undo; Quick Inbox notes from this endpoint wait for you to sort them.

## Money entry without opening the app
To log "coffee 65" or "เงินเดือน +12000" (parsed like the Telegram bot; Samsung and iPad steps) see [shortcut-quick-add.md](shortcut-quick-add.md).
