/**
 * Google Calendar + unread mail headers -> Life OS. Runs in YOUR Google account (script.google.com).
 * Every 15 minutes it pushes: your next 7 days of calendar events, and the sender + subject of unread
 * important mail. Mail bodies are never read or sent. The token can only push this feed.
 *
 * Setup: see docs/google.md. In short: paste this file, add Script property SYNC_TOKEN (the same value as the
 * GitHub secret GOOGLE_SYNC_TOKEN), run install() once and allow access.
 *
 * Exams (optional, OFF until you turn it on): with EXAMS_TO_CALENDAR = true the script copies your upcoming
 * Study OS exams (Life OS sends them back after each push) into ONE calendar of its own, "Study OS exams",
 * as all-day events with reminders. It only ever creates, moves or removes events in that calendar that carry
 * its own tag, so running it again never makes duplicates. Your other calendars are never written.
 */
const LIFE_OS_URL = "https://personal-life-os.kasidit09022550.workers.dev";
const TZ = "Asia/Bangkok";
const DAYS_AHEAD = 7;
// Gmail search for "important" unread mail. Set to "" to push no mail at all.
const MAIL_QUERY = "in:inbox is:unread is:important newer_than:3d -category:promotions -category:social";
const MAIL_LIMIT = 15;
// Exams -> Google Calendar. false = nothing is written to Google. Set to true after reading docs/google.md.
const EXAMS_TO_CALENDAR = false;
const EXAM_CALENDAR = "Study OS exams";
const EXAM_TAG = "studyos_key";
// Popup reminders, in minutes before the exam day starts (00:00): 900 = 09:00 the day before, 240 = 20:00 the day before.
const EXAM_REMINDERS = [900, 240];

function iso(d) { return Utilities.formatDate(d, "UTC", "yyyy-MM-dd'T'HH:mm:ss'Z'"); }
function day(d) { return Utilities.formatDate(d, TZ, "yyyy-MM-dd"); }

function collectEvents() {
  const from = new Date(); from.setHours(0, 0, 0, 0);
  const to = new Date(from.getTime() + DAYS_AHEAD * 86400000);
  const out = [];
  for (const cal of CalendarApp.getAllOwnCalendars()) {
    if (cal.getName() === EXAM_CALENDAR) continue; // its exams already come from Study OS
    for (const e of cal.getEvents(from, to)) {
      if (e.getMyStatus() === CalendarApp.GuestStatus.NO) continue; // declined
      const priv = e.getVisibility() === CalendarApp.Visibility.PRIVATE;
      const allDay = e.isAllDayEvent();
      out.push({
        id: e.getId(),
        title: priv ? "Busy" : e.getTitle(),
        start: allDay ? day(e.getAllDayStartDate()) : iso(e.getStartTime()),
        end: allDay ? day(e.getAllDayEndDate()) : iso(e.getEndTime()),
        all_day: allDay,
        location: priv ? "" : e.getLocation() || "",
      });
    }
  }
  return out.slice(0, 150);
}

function collectMail() {
  if (!MAIL_QUERY) return [];
  return GmailApp.search(MAIL_QUERY, 0, MAIL_LIMIT).map(function (t) {
    const last = t.getMessages().slice(-1)[0];
    return { id: t.getId(), from: String(last.getFrom()).replace(/<.*>/, "").replace(/"/g, "").trim(), subject: t.getFirstMessageSubject(), date: iso(t.getLastMessageDate()), unread: t.isUnread() };
  });
}

function sync() {
  const token = PropertiesService.getScriptProperties().getProperty("SYNC_TOKEN");
  if (!token) throw new Error("Add the Script property SYNC_TOKEN first (Project settings > Script properties).");
  const res = UrlFetchApp.fetch(LIFE_OS_URL + "/api/google-sync", {
    method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { Authorization: "Bearer " + token },
    payload: JSON.stringify({ events: collectEvents(), mail: collectMail() }),
  });
  console.log(res.getResponseCode() + " " + res.getContentText());
  if (res.getResponseCode() !== 200) throw new Error("Life OS answered " + res.getResponseCode());
  syncExams(JSON.parse(res.getContentText()).exams);
}

/** The script's own exam calendar; created on first use. Never any other calendar. */
function examCalendar() {
  return CalendarApp.getOwnedCalendarsByName(EXAM_CALENDAR)[0] || CalendarApp.createCalendar(EXAM_CALENDAR, { color: CalendarApp.Color.GRAY, summary: "Copied from Study OS by the Life OS script. Edit exams in Study OS." });
}
function parseDay(s) { const p = s.split("-").map(Number); return new Date(p[0], p[1] - 1, p[2]); }

/**
 * Makes the "Study OS exams" calendar match the exam list: one all-day event per exam key.
 * New exam -> create; title or date changed -> update that event; duplicates of a key -> removed;
 * an exam no longer upcoming in Study OS -> its event is removed. Only events with our tag are touched.
 */
function syncExams(exams) {
  if (!EXAMS_TO_CALENDAR || !Array.isArray(exams)) return;
  const cal = examCalendar();
  const from = new Date(); from.setHours(0, 0, 0, 0);
  const to = new Date(from.getTime() + 400 * 86400000);
  const have = {};
  cal.getEvents(from, to).forEach(function (e) { const k = e.getTag(EXAM_TAG); if (k) (have[k] = have[k] || []).push(e); });
  const want = {};
  let made = 0, changed = 0, removed = 0;
  exams.forEach(function (x) {
    if (!x || !/^so-[0-9a-f]{16}$/.test(x.key) || !/^\d{4}-\d{2}-\d{2}$/.test(x.date) || want[x.key]) return;
    want[x.key] = true;
    const title = "📝 " + x.title + (x.course ? " (" + x.course + ")" : "");
    const list = have[x.key] || [];
    let e = list.shift();
    list.forEach(function (dup) { dup.deleteEvent(); removed++; });
    if (!e) {
      e = cal.createAllDayEvent(title, parseDay(x.date));
      e.setTag(EXAM_TAG, x.key); e.removeAllReminders();
      EXAM_REMINDERS.forEach(function (m) { e.addPopupReminder(m); });
      made++;
      return;
    }
    if (e.getTitle() !== title) { e.setTitle(title); changed++; }
    if (day(e.getAllDayStartDate()) !== x.date) { e.setAllDayDate(parseDay(x.date)); changed++; }
  });
  Object.keys(have).forEach(function (k) { if (!want[k]) have[k].forEach(function (e) { e.deleteEvent(); removed++; }); });
  console.log("exams: " + made + " added, " + changed + " changed, " + removed + " removed (" + EXAM_CALENDAR + ")");
}

/** Shows what syncExams would do, without writing anything. Run it from the editor before turning exams on. */
function previewExams() {
  const token = PropertiesService.getScriptProperties().getProperty("SYNC_TOKEN");
  const res = UrlFetchApp.fetch(LIFE_OS_URL + "/api/google-sync", {
    method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { Authorization: "Bearer " + token },
    payload: JSON.stringify({ events: collectEvents(), mail: collectMail() }),
  });
  const exams = (JSON.parse(res.getContentText()).exams || []);
  console.log(exams.length + " upcoming exam(s) would be in \"" + EXAM_CALENDAR + "\":");
  exams.forEach(function (x) { console.log("  " + x.date + "  " + x.title + (x.course ? " (" + x.course + ")" : "")); });
}

/** Run once: creates the 15-minute trigger (and asks for Calendar + Gmail access). */
function install() {
  ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === "sync"; }).forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("sync").timeBased().everyMinutes(15).create();
  sync();
}

// ---------------------------------------------------------------------------------------------
// Weekly backup to Drive (optional). Needs the Script property BACKUP_TOKEN (same value as the GitHub
// secret BACKUP_TOKEN). Every Sunday ~03:00 it saves one JSON file with ALL Life OS data and the Study OS
// export into the Drive folder below and keeps the newest BACKUP_KEEP files. Run installBackup() once.
const BACKUP_FOLDER = "Life OS + Study OS backups";
const BACKUP_PREFIX = "ecosystem-backup-";
const BACKUP_KEEP = 8;

function backupFolder() {
  const it = DriveApp.getFoldersByName(BACKUP_FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(BACKUP_FOLDER);
}

function backup() {
  const token = PropertiesService.getScriptProperties().getProperty("BACKUP_TOKEN");
  if (!token) throw new Error("Add the Script property BACKUP_TOKEN first (Project settings > Script properties).");
  const res = UrlFetchApp.fetch(LIFE_OS_URL + "/api/backup-export", { method: "get", muteHttpExceptions: true, headers: { Authorization: "Bearer " + token } });
  if (res.getResponseCode() !== 200) throw new Error("Life OS answered " + res.getResponseCode() + ": " + res.getContentText().slice(0, 200));
  const text = res.getContentText();
  const data = JSON.parse(text); // refuse to save something that is not the backup
  if (data.format !== "ecosystem-backup-v1" || !data.life) throw new Error("Unexpected backup format.");
  const folder = backupFolder();
  const name = BACKUP_PREFIX + Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd_HHmm") + ".json";
  folder.createFile(name, text, "application/json");
  // Keep the newest BACKUP_KEEP backups made by this script; older ones go to the Drive trash (30 days to undo).
  const files = [];
  const it = folder.getFiles();
  while (it.hasNext()) { const f = it.next(); if (f.getName().indexOf(BACKUP_PREFIX) === 0) files.push(f); }
  files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  files.slice(BACKUP_KEEP).forEach(function (f) { f.setTrashed(true); });
  console.log("saved " + name + " (" + Math.round(text.length / 1024) + " KB)" + (data.study ? "" : ", Study OS: " + data.study_error) + "; kept " + Math.min(files.length, BACKUP_KEEP));
}

/** Run once: weekly trigger, Sunday around 03:00 Bangkok, and one backup now. */
function installBackup() {
  ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === "backup"; }).forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("backup").timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(3).inTimezone(TZ).create();
  backup();
}
