/**
 * Google Calendar + unread mail headers -> Life OS. Runs in YOUR Google account (script.google.com).
 * Every 15 minutes it pushes: your next 7 days of calendar events, and the sender + subject of unread
 * important mail. Mail bodies are never read or sent. The token can only push this feed.
 *
 * Setup: see docs/google.md. In short: paste this file, add Script property SYNC_TOKEN (the same value as the
 * GitHub secret GOOGLE_SYNC_TOKEN), run install() once and allow access.
 */
const LIFE_OS_URL = "https://personal-life-os.kasidit09022550.workers.dev";
const TZ = "Asia/Bangkok";
const DAYS_AHEAD = 7;
// Gmail search for "important" unread mail. Set to "" to push no mail at all.
const MAIL_QUERY = "in:inbox is:unread is:important newer_than:3d -category:promotions -category:social";
const MAIL_LIMIT = 15;

function iso(d) { return Utilities.formatDate(d, "UTC", "yyyy-MM-dd'T'HH:mm:ss'Z'"); }
function day(d) { return Utilities.formatDate(d, TZ, "yyyy-MM-dd"); }

function collectEvents() {
  const from = new Date(); from.setHours(0, 0, 0, 0);
  const to = new Date(from.getTime() + DAYS_AHEAD * 86400000);
  const out = [];
  for (const cal of CalendarApp.getAllOwnCalendars()) {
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
}

/** Run once: creates the 15-minute trigger (and asks for Calendar + Gmail access). */
function install() {
  ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === "sync"; }).forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("sync").timeBased().everyMinutes(15).create();
  sync();
}
