/**
 * Classroom - Course Sync (2026-11-29)
 * Run this in your UNIVERSITY Google account (the one that has Google Classroom).
 *
 * What it does, within minutes of a Classroom email (checked every minute), and every 5 minutes as a backup
 * (Classroom has no push for announcements or materials; keep its email notifications on):
 *  - reads every ACTIVE Classroom course you are a student in
 *  - copies every Drive file attached to Materials, Assignments and Announcements
 *    into  01_Projects / <term> Semester / <course> /   in your personal Drive
 *  - writes YouTube / web / Form links into one Doc "Links" per course
 *  - never copies the same file twice; never deletes or edits anything
 *  - a new term (e.g. "2/2569" in the course name) gets its own folder "2569-2 Semester"
 *    and you get an email; old terms are NOT moved automatically
 *  - (optional) pushes the list of assignments you have not turned in to Life OS (POST /api/classroom-sync),
 *    so they show on Today without Notion. Needs Script properties LIFE_OS_URL and CLASSROOM_SYNC_TOKEN.
 *
 * Setup (once):
 *  1. Personal Drive: share the folder 01_Projects with your university account as Editor.
 *  2. Here: Services (+) -> Google Classroom API -> Add.
 *  3. Run dryRun, allow permissions, read the Execution log. Nothing is copied.
 *  4. Run syncNow to copy for real (if it stops at ~5 minutes, run it again: it continues).
 *  5. Run setup to make it run by itself (checks mail every minute, full run every 5 minutes). Allow Gmail when asked.
 *  7. (Study OS tasks, optional) Script properties: STUDY_OS_URL = https://<your-study-progress-worker>.workers.dev,
 *     STUDY_OS_CLASSROOM_TOKEN = the same value as the Study OS GitHub secret CLASSROOM_PUSH_TOKEN.
 *  6. (Life OS tasks) Project Settings > Script properties: LIFE_OS_URL = https://<your-life-os>.workers.dev
 *     and CLASSROOM_SYNC_TOKEN = the same token as the GitHub secret CLASSROOM_SYNC_TOKEN. Never paste it in chat.
 *     Needs the oauthScopes in appsscript.json to include script.external_request,
 *     and https://mail.google.com/ (to see that a Classroom email arrived; nothing is read, sent or changed).
 */

var ROOT_ID = '1cWDNZpK2jcmcE8siLm2MMpW5L1t6qji1'; // 01_Projects (personal Drive)
var TIME_LIMIT_MS = 5 * 60 * 1000;

// Short folder names. Keys are matched against the course name (first match wins).
var COURSE_NAMES = [
  [/1201101|Foundations of Accounting/i, 'Accounting'],
  [/1201118|Spreadsheet/i, 'Excel for Accounting'],
  [/1202221|Economics/i, 'Economics'],
  [/11061001|Mathematics for Life/i, 'Mathematics for Life'],
  [/16011001|Global Citizenship/i, 'Global Citizenship'],
  [/English/i, 'English']
];

var DRY = true, started = 0, stats = { files: 0, links: 0, skipped: 0, errors: 0 };

function dryRun() { DRY = true; run_(); }
function syncNow() {
  // A long run must not overlap the next one, or the same file is copied twice.
  if (!LockService.getScriptLock().tryLock(0)) { log_('Already running.'); return false; }
  DRY = false; run_();
}

function setup() {
  stop();
  ScriptApp.newTrigger('watchMail').timeBased().everyMinutes(1).create();
  ScriptApp.newTrigger('syncNow').timeBased().everyMinutes(5).create();
  log_('Triggers set: watchMail every minute, syncNow every 5 minutes.');
}

/** Sync only when a Classroom email newer than the last one seen has arrived. */
function watchMail() {
  var threads = GmailApp.search('from:no-reply@classroom.google.com newer_than:1d', 0, 10);
  var newest = Math.max.apply(null, [0].concat(threads.map(function (t) { return t.getLastMessageDate().getTime(); })));
  var props = PropertiesService.getScriptProperties();
  var last = props.getProperty('LAST_MAIL') || '0';
  if (newest <= Number(last)) return;
  props.setProperty('LAST_MAIL', String(newest));
  if (syncNow() === false) props.setProperty('LAST_MAIL', last);   // another run is busy: try again next minute
}

function stop() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncNow' || t.getHandlerFunction() === 'watchMail') ScriptApp.deleteTrigger(t);
  });
  log_('Triggers removed. Nothing else changed.');
}

function run_() {
  started = Date.now();
  stats = { files: 0, links: 0, skipped: 0, errors: 0 };
  log_('=== ' + (DRY ? 'DRY RUN (nothing is copied)' : 'SYNC') + ' ===');
  var root = DriveApp.getFolderById(ROOT_ID);
  var courses = list_(function (tok) {
    return Classroom.Courses.list({ studentId: 'me', courseStates: ['ACTIVE'], pageSize: 50, pageToken: tok });
  }, 'courses');

  try { pushTasks_(courses); } catch (e) { log_('Life OS push failed: ' + e.message); stats.errors++; }

  for (var i = 0; i < courses.length; i++) {
    if (outOfTime_()) break;
    var c = courses[i];
    var full = c.name + ' ' + (c.section || '');
    var term = termFolderName_(full, c.creationTime);
    var course = courseName_(full);
    log_('--- ' + c.name + '  ->  ' + term + ' / ' + course);
    var termFolder = getOrCreate_(root, term, true);
    var courseFolder = getOrCreate_(termFolder, course, false);

    var posts = []
      .concat(list_(function (tok) { return Classroom.Courses.CourseWorkMaterials.list(c.id, { pageSize: 50, pageToken: tok }); }, 'courseWorkMaterial'))
      .concat(list_(function (tok) { return Classroom.Courses.CourseWork.list(c.id, { pageSize: 50, pageToken: tok }); }, 'courseWork'))
      .concat(list_(function (tok) { return Classroom.Courses.Announcements.list(c.id, { pageSize: 50, pageToken: tok }); }, 'announcements'));

    posts.forEach(function (p) {
      if (outOfTime_()) return;
      var postTitle = p.title || (p.text ? String(p.text).split('\n')[0].slice(0, 60) : 'Announcement');
      (p.materials || []).forEach(function (m) { handleMaterial_(m, postTitle, courseFolder, c.name); });
    });
  }

  log_('=== ' + (DRY ? 'would copy ' : 'copied ') + stats.files + ' file(s), ' + stats.links + ' link(s); already done ' +
       stats.skipped + '; errors ' + stats.errors + (outOfTime_() ? '. Stopped at the time limit: run again to continue.' : '') + ' ===');
}

function handleMaterial_(m, postTitle, folder, courseLabel) {
  var props = PropertiesService.getScriptProperties();
  if (m.driveFile && m.driveFile.driveFile) {
    var src = m.driveFile.driveFile;
    var key = 'f_' + src.id;
    if (props.getProperty(key)) { stats.skipped++; return; }
    var title = src.title || src.id;
    if (alreadyThere_(src.id, title, folder)) { if (!DRY) props.setProperty(key, '1'); stats.skipped++; return; }
    if (DRY) { log_('[would copy] ' + title); stats.files++; return; }
    try {
      var copy = DriveApp.getFileById(src.id).makeCopy(title, folder);
      copy.setDescription('From Classroom: ' + courseLabel + ' / ' + postTitle + '\nOriginal: ' + (src.alternateLink || src.id));
      props.setProperty(key, copy.getId());
      log_('[copied] ' + title); stats.files++;
    } catch (e) {
      // Folders, or files the teacher does not let students copy: keep a link instead.
      addLink_(folder, title + ' (could not copy: ' + e.message + ')', src.alternateLink || ('https://drive.google.com/open?id=' + src.id), postTitle, key);
      stats.errors++;
    }
    return;
  }
  if (m.youtubeVideo) return addLink_(folder, m.youtubeVideo.title || 'YouTube', m.youtubeVideo.alternateLink, postTitle);
  if (m.link) return addLink_(folder, m.link.title || m.link.url, m.link.url, postTitle);
  if (m.form) return addLink_(folder, m.form.title || 'Google Form', m.form.formUrl, postTitle);
}

/** Same name and size already in the folder (copied by hand, or posted twice): do not add it again. */
function alreadyThere_(id, title, folder) {
  try {
    var size = DriveApp.getFileById(id).getSize();
    var it = folder.getFilesByName(title);
    while (size > 0 && it.hasNext()) if (it.next().getSize() === size) return true;
  } catch (e) { /* unreadable: let the copy below report it */ }
  return false;
}

function addLink_(folder, title, url, postTitle, doneKey) {
  if (!url) return;
  var props = PropertiesService.getScriptProperties();
  var key = doneKey || ('l_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, url)));
  if (props.getProperty(key)) { stats.skipped++; return; }
  if (DRY) { log_('[would add link] ' + title + '  ' + url); stats.links++; return; }
  var doc = linksDoc_(folder);
  doc.getBody().appendListItem(title + '  (' + postTitle + ')').setLinkUrl(url);
  doc.saveAndClose();
  props.setProperty(key, '1');
  stats.links++;
}

function linksDoc_(folder) {
  var it = folder.getFilesByName('Links');
  if (it.hasNext()) return DocumentApp.openById(it.next().getId());
  var doc = DocumentApp.create('Links');
  doc.getBody().appendParagraph('Links from Google Classroom (added automatically)');
  DriveApp.getFileById(doc.getId()).moveTo(folder);
  return doc;
}

/* ---------- names ---------- */
function termFolderName_(text, created) {
  var m = /\b([12]|S)\s*\/\s*(25\d\d)\b/.exec(text);
  if (m) return m[2] + '-' + (m[1] === 'S' ? '3' : m[1]) + ' Semester';
  // No term in the name: guess from the course creation date (Thai academic year starts in June).
  var d = created ? new Date(created) : new Date();
  var be = d.getFullYear() + 543, mo = d.getMonth() + 1;
  if (mo >= 6 && mo <= 10) return be + '-1 Semester';
  if (mo >= 11) return be + '-2 Semester';
  return (be - 1) + '-2 Semester';
}

function courseName_(text) {
  for (var i = 0; i < COURSE_NAMES.length; i++) if (COURSE_NAMES[i][0].test(text)) return COURSE_NAMES[i][1];
  return String(text).replace(/^\s*\d{6,8}\s+/, '').replace(/\b[12S]\s*\/\s*25\d\d\b.*$/i, '')
    .replace(/\bSec(tion)?\.?\s*\d+.*$/i, '').replace(/[\\/:*?"<>|]/g, '').trim() || 'Other course';
}

/* ---------- helpers ---------- */
function getOrCreate_(parent, name, isTerm) {
  var it = parent.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  if (DRY) { log_('[would create folder] ' + parent.getName() + ' / ' + name); return parent; }
  var f = parent.createFolder(name);
  log_('[created folder] ' + parent.getName() + ' / ' + name);
  if (isTerm) {
    try {
      MailApp.sendEmail(Session.getActiveUser().getEmail(), 'New semester folder: ' + name,
        'Classroom - Course Sync made the folder "' + name + '" in 01_Projects.\n' +
        'When the old term is finished, move its folder to 04_Archives yourself. Nothing was moved automatically.');
    } catch (e) { log_('Could not send email: ' + e.message); }
  }
  return f;
}

function list_(fetch, field) {
  var out = [], tok;
  do {
    var res;
    try { res = fetch(tok); } catch (e) { log_('Could not read ' + field + ': ' + e.message); stats.errors++; break; }
    out = out.concat(res[field] || []);
    tok = res.nextPageToken;
  } while (tok);
  return out;
}

function outOfTime_() { return Date.now() - started > TIME_LIMIT_MS; }
function log_(s) { console.log(s); }

/* ---------- assignments → Life OS (replaces Classroom → Notion) ---------- */
var TASK_LOOKBACK_DAYS = 21;   // assignments due earlier than this are not sent

function pushTasks_(courses) {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('LIFE_OS_URL'), token = props.getProperty('CLASSROOM_SYNC_TOKEN');
  var studyUrl = props.getProperty('STUDY_OS_URL'), studyToken = props.getProperty('STUDY_OS_CLASSROOM_TOKEN');
  var toLife = !!(url && token), toStudy = !!(studyUrl && studyToken);
  if (!toLife) log_('Life OS push skipped (LIFE_OS_URL / CLASSROOM_SYNC_TOKEN not set).');
  if (!toStudy) log_('Study OS push skipped (STUDY_OS_URL / STUDY_OS_CLASSROOM_TOKEN not set).');
  if (!toLife && !toStudy) return;
  var since = Date.now() - TASK_LOOKBACK_DAYS * 86400000, tasks = [], complete = true;
  courses.forEach(function (c) {
    var course = courseName_(c.name + ' ' + (c.section || ''));
    var work = list_(function (tok) { return Classroom.Courses.CourseWork.list(c.id, { pageSize: 50, pageToken: tok }); }, 'courseWork');
    work.forEach(function (w) {
      var due = dueIso_(w);
      if (due && Date.parse(due) < since) return;
      if (!due && Date.parse(w.creationTime || 0) < since) return;
      var done = false;
      try {
        var subs = Classroom.Courses.CourseWork.StudentSubmissions.list(c.id, w.id, { userId: 'me' }).studentSubmissions || [];
        done = subs.some(function (x) { return x.state === 'TURNED_IN' || x.state === 'RETURNED'; });
      } catch (e) { complete = false; log_('Could not read submission for ' + w.title + ': ' + e.message); }
      tasks.push({ id: c.id + '_' + w.id, title: w.title, course: course, due: due, url: w.alternateLink, done: done });
    });
  });
  // A partial list would close assignments that were not read: send only a complete one.
  if (!complete) { log_('Life OS push skipped: some submissions could not be read.'); return; }
  var open = tasks.filter(function (t) { return !t.done; }).length;
  if (DRY) { log_('[would push to ' + (toLife ? 'Life OS ' : '') + (toStudy ? 'Study OS' : '') + '] ' + open + ' open assignment(s) of ' + tasks.length); return; }
  var body = JSON.stringify({ tasks: tasks });
  if (toLife) {
    var res = UrlFetchApp.fetch(url.replace(/\/+$/, '') + '/api/classroom-sync', { method: 'post', contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + token }, payload: body, muteHttpExceptions: true });
    log_('Life OS push: HTTP ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 200));
  }
  // Study OS (1 Dec 2026): same list to the Study OS progress Worker, shown under Tasks on Today and on the calendar.
  if (toStudy) {
    var r2 = UrlFetchApp.fetch(studyUrl.replace(/\/+$/, '') + '/classroom', { method: 'post', contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + studyToken }, payload: body, muteHttpExceptions: true });
    log_('Study OS push: HTTP ' + r2.getResponseCode() + ' ' + r2.getContentText().slice(0, 200));
  }
}

/** Classroom due date/time (UTC) → ISO with +07:00, or null. */
function dueIso_(w) {
  if (!w.dueDate) return null;
  var d = w.dueDate, t = w.dueTime || {};
  var ms = w.dueTime ? Date.UTC(d.year, d.month - 1, d.day, t.hours || 0, t.minutes || 0)
    : Date.UTC(d.year, d.month - 1, d.day, 16, 59);   // no time = 23:59 Bangkok
  return Utilities.formatDate(new Date(ms), 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm:00'+07:00'");
}
