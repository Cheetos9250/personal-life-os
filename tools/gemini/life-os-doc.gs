/**
 * Life OS → Google Doc + Google Sheet + code Docs (for the Gemini app), same pattern as Study OS.
 * Runs in YOUR Google account (script.google.com). Every 15 minutes it reads your Life OS data from the
 * read-only endpoints of the Life OS Worker and writes:
 *   - a Google Doc "Life OS live" (money this month and last 6 months, balances, schedule, tasks, clips, ideas, inbox, projects, bills, check-ins, habits, journal, goals, skincare)
 *   - a Google Sheet "Life OS data" with tabs Summary, Transactions, Clips, Tasks, Events, Balances, Habits, Journal, Goals, Skincare, Products, Inbox, Projects, Board, Bills, Checkins (new tabs appear by themselves; no script change needed). Journal, Checkins, Skincare, Products and Balances come only when the Worker variable GEMINI_SHARE_PRIVATE=on; otherwise their old copies are wiped.
 * Once a day it also copies the app's source code (from the Worker, because the repo is private) into Docs
 * "Life OS code – <part>" plus "Life OS code – index". Everything lands in one Drive folder "Life OS for Gemini".
 * In Gemini: "@Google Drive read my Life OS live doc, where did my money go this month?"
 * or "@Google Drive read Life OS code – index, then explain src/clips.js".
 *
 * Setup (once):
 * 1. script.google.com → New project → paste this file → Save.
 * 2. Project Settings (gear) → Script properties → Add: LIFE_OS_TOKEN = your GEMINI_READ_TOKEN.
 *    (The token stays in your Google account. Never paste it into a chat.)
 * 3. Choose the function "setup" and press Run. Allow the permissions it asks for.
 * 4. Choose "setupCode" and press Run (copies the code).
 * To stop: run "stop" and "stopCode". To revoke: change the GitHub secret GEMINI_READ_TOKEN and redeploy.
 */
var BASE_URL = 'https://personal-life-os.<your-subdomain>.workers.dev';
var DOC_NAME = 'Life OS live';
var SHEET_NAME = 'Life OS data';
var FOLDER_NAME = 'Life OS for Gemini';

function token_() {
  var t = PropertiesService.getScriptProperties().getProperty('LIFE_OS_TOKEN');
  if (!t) throw new Error('Add the script property LIFE_OS_TOKEN first (Project Settings → Script properties).');
  return t;
}
function get_(path) {
  var res = UrlFetchApp.fetch(BASE_URL + path, { headers: { Authorization: 'Bearer ' + token_() }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('Life OS ' + path + ' answered HTTP ' + res.getResponseCode());
  return res.getContentText();
}

function setup() {
  var props = PropertiesService.getScriptProperties();
  token_();
  if (!props.getProperty('DOC_ID')) props.setProperty('DOC_ID', DocumentApp.create(DOC_NAME).getId());
  if (!props.getProperty('SHEET_ID')) props.setProperty('SHEET_ID', SpreadsheetApp.create(SHEET_NAME).getId());
  stop();
  ScriptApp.newTrigger('refresh').timeBased().everyMinutes(15).create();
  refresh();
  Logger.log('Done. Folder: ' + gatherFiles());
}

function refresh() {
  var props = PropertiesService.getScriptProperties();
  var doc = DocumentApp.openById(props.getProperty('DOC_ID'));
  var stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm');
  doc.getBody().setText('Life OS live data (updated ' + stamp + ' Bangkok, refreshes every 15 minutes)\n\n' + get_('/gemini/summary'));
  doc.saveAndClose();
  refreshSheet();
  gatherFiles();
}

function refreshSheet() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SHEET_ID')) props.setProperty('SHEET_ID', SpreadsheetApp.create(SHEET_NAME).getId());
  var sheets = JSON.parse(get_('/gemini/export')).sheets;
  var ss = SpreadsheetApp.openById(props.getProperty('SHEET_ID'));
  Object.keys(sheets).forEach(function (name) {
    var rows = sheets[name];
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    sh.clearContents();
    if (!rows.length) return;
    var width = rows.reduce(function (w, r) { return Math.max(w, r.length); }, 1);
    var data = rows.map(function (r) { var x = r.slice(); while (x.length < width) x.push(''); return x; });
    sh.getRange(1, 1, data.length, width).setNumberFormat('@').setValues(data);
    sh.setFrozenRows(name === 'Summary' ? 0 : 1);
  });
  // Private tabs the Worker no longer sends (GEMINI_SHARE_PRIVATE is off): wipe the old copy so it does not linger in Drive.
  // 'Ideas' is gone too: ideas live in the Inbox tab since 2026-11-28.
  ['Journal', 'Checkins', 'Skincare', 'Products', 'Balances', 'Ideas'].forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (sh && !sheets[name]) sh.clearContents();
  });
  // remove the empty default tab ("Sheet1" / "ชีต1"), never a tab with content
  ss.getSheets().forEach(function (sh) {
    if (!sheets[sh.getName()] && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });
}

/* Keeps the Doc, the Sheet and every code Doc in one Drive folder "Life OS for Gemini". */
function gatherFiles() {
  var props = PropertiesService.getScriptProperties(), folder = null, fid = props.getProperty('FOLDER_ID');
  if (fid) { try { folder = DriveApp.getFolderById(fid); if (folder.isTrashed()) folder = null; } catch (e) { folder = null; } }
  if (!folder) { folder = DriveApp.createFolder(FOLDER_NAME); props.setProperty('FOLDER_ID', folder.getId()); }
  var ids = [props.getProperty('DOC_ID'), props.getProperty('SHEET_ID')];
  var code = JSON.parse(props.getProperty('CODE_DOCS') || '{}');
  Object.keys(code).forEach(function (k) { ids.push(code[k]); });
  ids.filter(Boolean).forEach(function (id) {
    var file = DriveApp.getFileById(id), inside = false, parents = file.getParents();
    while (parents.hasNext()) if (parents.next().getId() === folder.getId()) inside = true;
    if (!inside) file.moveTo(folder);
  });
  return folder.getUrl();
}

function stop() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'refresh') ScriptApp.deleteTrigger(t); });
}

/* ---------- Life OS code → Google Docs ----------
 * The repo is private, so the code comes from the Worker (GET /gemini/code, same token), bundled at each deploy.
 * Runs once a day at 04:00 Bangkok and does nothing when the code has not changed. Each Doc holds at most
 * 100,000 characters (larger Docs made the Docs service stop for Study OS); a very large file is split into
 * pieces. Docs from an older layout go to the Drive trash. */
var CODE_PREFIX = 'Life OS code – ';
var CODE_MAX = 100000;
var CODE_GROUPS = [
  ['app screens', /^public\/[^\/]+\.(html|js|css|json|svg)$/],
  ['server', /^src\/.+\.js$/],
  ['database and deploy', /^(migrations\/[^\/]+\.sql|wrangler\.toml|package\.json|\.github\/workflows\/[^\/]+\.yml|tools\/[^\/]+\/[^\/]+\.gs)$/],
  ['docs', /^(README\.md|docs\/.+\.md)$/],
  ['tests and scripts', /^(test\/[^\/]+\.js|scripts\/[^\/]+\.(mjs|js|py))$/]
];

function codeGroupOf(path) {
  for (var i = 0; i < CODE_GROUPS.length; i++) if (CODE_GROUPS[i][1].test(path)) return CODE_GROUPS[i][0];
  return '';
}

function codeParts(group, files) {
  var parts = [], cur = null, room = CODE_MAX - 200;
  function add(block, path) {
    if (!cur || (cur.text.length + block.length > CODE_MAX && cur.paths.length)) { cur = { paths: [], text: '' }; parts.push(cur); }
    if (cur.paths.indexOf(path) < 0) cur.paths.push(path);
    cur.text += block;
  }
  files.forEach(function (f) {
    if (f.text.length <= room) { add('\n\n===== FILE: ' + f.path + ' =====\n' + f.text, f.path); return; }
    for (var i = 0, n = Math.ceil(f.text.length / room); i < n; i++)
      add('\n\n===== FILE: ' + f.path + ' (piece ' + (i + 1) + '/' + n + ') =====\n' + f.text.slice(i * room, (i + 1) * room), f.path);
  });
  parts.forEach(function (p, i) { p.name = CODE_PREFIX + group + (parts.length > 1 ? ' (' + (i + 1) + '/' + parts.length + ')' : ''); });
  return parts;
}

function setupCode() {
  stopCode();
  ScriptApp.newTrigger('refreshCode').timeBased().everyDays(1).atHour(4).create();
  PropertiesService.getScriptProperties().deleteProperty('CODE_SHA');
  refreshCode();
  Logger.log('Done. Folder: ' + gatherFiles());
}

function refreshCode() {
  var props = PropertiesService.getScriptProperties();
  var bundle = JSON.parse(get_('/gemini/code'));
  if (!bundle.files || !bundle.files.length) throw new Error('The Worker has no code bundle yet. Redeploy Life OS (Test and Deploy) first.');
  if (bundle.sha && bundle.sha === props.getProperty('CODE_SHA')) return; // nothing changed since the last copy
  var files = bundle.files.filter(function (f) { return codeGroupOf(f.path); });
  var paths = files.map(function (f) { return f.path; }), texts = files.map(function (f) { return f.text; });
  var written = {}, docs = JSON.parse(props.getProperty('CODE_DOCS') || '{}'), index = [];
  var stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm');
  CODE_GROUPS.forEach(function (g) {
    var files = [];
    paths.forEach(function (p, k) { if (codeGroupOf(p) === g[0]) files.push({ path: p, text: texts[k] }); });
    codeParts(g[0], files).forEach(function (part) {
      if (!docs[part.name]) { docs[part.name] = DocumentApp.create(part.name).getId(); props.setProperty('CODE_DOCS', JSON.stringify(docs)); }
      var d = DocumentApp.openById(docs[part.name]);
      d.getBody().setText('Life OS source code: ' + part.name.slice(CODE_PREFIX.length) + ' (copied ' + stamp + ' Bangkok, commit ' + String(bundle.sha).slice(0, 7) + ')' + part.text);
      d.saveAndClose();
      index.push(part.name + ':\n' + part.paths.map(function (p) { return '  ' + p; }).join('\n'));
      written[part.name] = true;
    });
  });
  Object.keys(docs).forEach(function (n) {
    if (n === CODE_PREFIX + 'index' || written[n]) return;
    try { DriveApp.getFileById(docs[n]).setTrashed(true); } catch (e) {}
    delete docs[n];
  });
  var name = CODE_PREFIX + 'index';
  if (!docs[name]) docs[name] = DocumentApp.create(name).getId();
  var d = DocumentApp.openById(docs[name]);
  d.getBody().setText('Life OS code index (copied ' + stamp + ' Bangkok, commit ' + String(bundle.sha).slice(0, 7) + ', ' + paths.length + ' files).\n' +
    'Life OS is a personal web app: Cloudflare Worker (src/) + D1 database (migrations/) + static PWA (public/). ' +
    'Each Doc below holds the full text of the files listed under it. Start with README.md in "' + CODE_PREFIX + 'docs".\n\n' + index.join('\n\n'));
  d.saveAndClose();
  props.setProperty('CODE_DOCS', JSON.stringify(docs));
  gatherFiles();
  if (bundle.sha) props.setProperty('CODE_SHA', bundle.sha);
}

function stopCode() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'refreshCode') ScriptApp.deleteTrigger(t); });
}
