# Telegram rooms (topics)

One bot (`TELEGRAM_BOT_TOKEN`) sends everything. With the secret `TELEGRAM_ROOMS` set, each kind goes to its own topic of one
Telegram group; without it (or for a room that is missing from it) the message goes to the private chat as before.

```json
{"group":"-1001234567890","payments":2,"plan":3,"news":4,"other":5}
```

| Room | What it gets | Sent by |
|---|---|---|
| `payments` | "Paid ฿…" after each payment; bill reminders | Money OS; Life OS |
| `plan` | Morning plan, evening review, Sunday weekly review | Life OS |
| `news` | Daily news headlines ([news.md](news.md)) | Life OS |
| `other` | Tasks, calendar, study and exam reminders; 🩺 system check | Life OS |

- `0` (or `1`) means the group's General topic.
- If Telegram refuses a room (topic deleted, bot removed), the message goes to the private chat instead.
- The first time a room is set, the bot posts one "This room gets: …" message there (within 15 minutes of the deploy).
- In the group the bot hears only the owner, and only commands, buttons and replies to its messages. Send notes and slips in the private chat.

## Setting it up
1. Create a group, turn on **Topics**, add the bot as an **admin** (without "remain anonymous" for yourself) with **Manage Topics** on.
2. While `TELEGRAM_ROOMS` is not set, send `/rooms` in the group: the bot makes Payments, Morning Plan and News (or says which switch is off; sending it
   again is safe). Or make the topics yourself and type the room's name in each one. Either way the bot keeps the ids in `notify_log` as
   `tgroom:<group>:<topic>:<text>` (`getUpdates` cannot be used while the webhook is on). Needs "bot replies" on in Settings.
3. Set the GitHub secret `TELEGRAM_ROOMS` to the same value in `personal-life-os` and `money-os`, exactly in the form above (no spaces), then deploy both.
   To go back to the private chat, delete the secret and deploy. It is a secret and not a variable because this repository and its logs are public.
