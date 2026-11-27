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
// Discount codes from promo mail. false = nothing extra is read. Set to true after reading docs/coupons.md.
// When on, for mail matching COUPON_QUERY the script sends sender, subject and the first 4,000 characters of the
// plain text to Life OS, which looks for codes and throws the text away. Nothing else in your mailbox is read.
const COUPONS_FROM_MAIL = false;
const COUPON_QUERY = 'newer_than:3d (from:shopee OR from:lazada OR from:tiktok OR "promo code" OR "coupon code" OR "voucher code" OR "use code" OR โค้ดส่วนลด OR คูปอง)';
const COUPON_LIMIT = 15;
// Scholarship mail -> Chances. false = nothing extra is read. Set to true after previewScholarships and docs/scholarship-mail.md.
// When on, only mail in the Gmail label SCHOLAR_LABEL (you file newsletters there with a filter) and, if
// SCHOLAR_FALLBACK is true, mail matching SCHOLAR_QUERY is read: sender, subject and the first 4,000 characters of text go to
// Life OS, which pulls out title, organizer, deadline and link and throws the text away. Your other mail is not read.
const SCHOLARSHIPS_FROM_MAIL = false;
const SCHOLAR_LABEL = "ทุน";
const SCHOLAR_FALLBACK = true;
const SCHOLAR_QUERY = 'newer_than:14d (ทุนการศึกษา OR ทุนเรียนต่อ OR scholarship OR "application deadline" OR "call for applications" OR "grant application")';
const SCHOLAR_LIMIT = 15;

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
  try { syncCoupons(token); } catch (e) { console.log("coupons failed: " + e.message); } // never stops the calendar sync
  try { syncScholarships(token); } catch (e) { console.log("scholarships failed: " + e.message); }
}

/** Pushes promo mail for code finding. Only when COUPONS_FROM_MAIL is true. Life OS skips mail it has already read. */
function promoMessages() {
  return GmailApp.search(COUPON_QUERY, 0, COUPON_LIMIT).map(function (t) {
    const last = t.getMessages().slice(-1)[0];
    return { id: last.getId(), from: String(last.getFrom()).replace(/<.*>/, "").replace(/"/g, "").trim(), subject: last.getSubject(), date: iso(last.getDate()), body: last.getPlainBody().slice(0, 4000) };
  });
}
function syncCoupons(token) {
  if (!COUPONS_FROM_MAIL) return;
  const res = UrlFetchApp.fetch(LIFE_OS_URL + "/api/coupon-ingest", {
    method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { Authorization: "Bearer " + token },
    payload: JSON.stringify({ messages: promoMessages() }),
  });
  console.log("coupons: " + res.getResponseCode() + " " + res.getContentText());
}

/** Lists which mails would be sent (sender and subject only). Sends nothing. Run it before turning COUPONS_FROM_MAIL on. */
function previewCoupons() {
  const list = GmailApp.search(COUPON_QUERY, 0, COUPON_LIMIT);
  console.log(list.length + " mail(s) match COUPON_QUERY:");
  list.forEach(function (t) { console.log("  " + String(t.getMessages().slice(-1)[0].getFrom()).replace(/<.*>/, "").trim() + " | " + t.getFirstMessageSubject()); });
}

/** Mail to scan for scholarships: the label first (via "label"), then the fallback search (via "query"). Same mail is listed once. */
function scholarThreads() {
  const out = [], seen = {};
  function add(threads, via) {
    threads.forEach(function (t) {
      const last = t.getMessages().slice(-1)[0], id = last.getId();
      if (!seen[id]) { seen[id] = 1; out.push({ t: t, last: last, via: via }); }
    });
  }
  if (SCHOLAR_LABEL && GmailApp.getUserLabelByName(SCHOLAR_LABEL)) add(GmailApp.search('label:"' + SCHOLAR_LABEL + '" newer_than:30d', 0, SCHOLAR_LIMIT), "label");
  if (SCHOLAR_FALLBACK && SCHOLAR_QUERY) add(GmailApp.search(SCHOLAR_QUERY, 0, SCHOLAR_LIMIT), "query");
  return out;
}
function syncScholarships(token) {
  if (!SCHOLARSHIPS_FROM_MAIL) return;
  const messages = scholarThreads().map(function (x) {
    return { id: x.last.getId(), via: x.via, from: String(x.last.getFrom()).replace(/<.*>/, "").replace(/"/g, "").trim(), subject: x.last.getSubject(), date: iso(x.last.getDate()), body: x.last.getPlainBody().slice(0, 4000) };
  });
  if (!messages.length) return;
  const res = UrlFetchApp.fetch(LIFE_OS_URL + "/api/scholarship-ingest", {
    method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { Authorization: "Bearer " + token },
    payload: JSON.stringify({ messages: messages }),
  });
  console.log("scholarships: " + res.getResponseCode() + " " + res.getContentText()); // counts only
}

/** Lists which mails would be read (sender and subject only). Sends nothing. Run it before turning SCHOLARSHIPS_FROM_MAIL on. */
function previewScholarships() {
  console.log(SCHOLAR_LABEL && GmailApp.getUserLabelByName(SCHOLAR_LABEL) ? 'Label "' + SCHOLAR_LABEL + '" found.' : 'No Gmail label "' + SCHOLAR_LABEL + '" yet (only the fallback search is used).');
  const list = scholarThreads();
  console.log(list.length + " mail(s) would be read (SCHOLARSHIPS_FROM_MAIL is " + SCHOLARSHIPS_FROM_MAIL + "):");
  list.forEach(function (x) { console.log("  [" + x.via + "] " + String(x.last.getFrom()).replace(/<.*>/, "").trim() + " | " + x.last.getSubject()); });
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
