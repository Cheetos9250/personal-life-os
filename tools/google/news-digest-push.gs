/**
 * News Digest → Life OS (replaces Notion as the source of the Telegram news bot, 30 Nov 2026).
 *
 * Reads today's section of the Google Doc "News Digest" and sends it to Life OS. The news bot then posts
 * the headlines to Telegram once, from 07:00 Bangkok time. Safe to run many times a day: the same day is overwritten.
 *
 * Doc format (newest day on top is fine, order does not matter):
 *   Heading (any heading level) that contains the date, e.g.  "2026-12-01 — ข่าววันนี้"
 *   then the headlines as bullet points or lines, until the next heading.
 *
 * Setup (personal Google account, the one that owns the Doc):
 *  1. script.google.com → New project → name it "Life OS - News Push" → paste this file → Save.
 *  2. Project Settings → Script properties (or run setProps once, see below):
 *       LIFE_OS_URL     = https://<your-life-os>.workers.dev
 *       NEWS_PUSH_TOKEN = the same value as the GitHub secret NEWS_PUSH_TOKEN (never paste it in chat)
 *       NEWS_DOC_ID     = optional; the Doc id from its URL. Without it the newest Doc named "News Digest" is used.
 *  3. Run dryRun once and allow access. Then run setup (pushes every hour).
 */
var DOC_NAME = 'News Digest';

function dryRun() { run_(true); }
function pushNow() { run_(false); }
function setup() {
  stop();
  ScriptApp.newTrigger('pushNow').timeBased().everyHours(1).create();
  Logger.log('Trigger set: pushNow every hour.');
}
function stop() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'pushNow') ScriptApp.deleteTrigger(t); });
}

function run_(dry) {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('LIFE_OS_URL'), token = props.getProperty('NEWS_PUSH_TOKEN');
  var doc = openDoc_(props.getProperty('NEWS_DOC_ID'));
  if (!doc) { Logger.log('No Google Doc named "' + DOC_NAME + '" found.'); return; }
  var day = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
  var news = todaySection_(doc, day);
  if (!news) { Logger.log('No section for ' + day + ' in the Doc yet.'); return; }
  Logger.log((dry ? '[dry run] ' : '') + news.title + ' · ' + news.count + ' headline(s)');
  if (dry) return;
  if (!url || !token) { Logger.log('Set LIFE_OS_URL and NEWS_PUSH_TOKEN first.'); return; }
  var res = UrlFetchApp.fetch(url.replace(/\/+$/, '') + '/api/news-push', { method: 'post', contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true,
    payload: JSON.stringify({ date: day, title: news.title, headlines: news.headlines, count: news.count, url: doc.getUrl() }) });
  Logger.log('Life OS news push: HTTP ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 200));
}

function openDoc_(id) {
  if (id) { try { return DocumentApp.openById(id); } catch (e) { Logger.log('NEWS_DOC_ID could not be opened: ' + e.message); } }
  var it = DriveApp.searchFiles('title = "' + DOC_NAME + '" and mimeType = "application/vnd.google-apps.document" and trashed = false');
  var best = null;
  while (it.hasNext()) { var f = it.next(); if (!best || f.getLastUpdated() > best.getLastUpdated()) best = f; }
  return best ? DocumentApp.openById(best.getId()) : null;
}

/** The heading that contains `day` and the lines under it, until the next heading. */
function todaySection_(doc, day) {
  var paras = doc.getBody().getParagraphs(), title = null, lines = [];
  for (var i = 0; i < paras.length; i++) {
    var p = paras[i], text = p.getText().trim(), heading = p.getHeading() !== DocumentApp.ParagraphHeading.NORMAL;
    if (heading) { if (title) break; if (text.indexOf(day) !== -1) title = text; continue; }
    if (title && text) lines.push(p.getType() === DocumentApp.ElementType.LIST_ITEM ? '• ' + text : text);
  }
  if (!title || !lines.length) return null;
  return { title: title.slice(0, 120), headlines: lines.join('\n').slice(0, 3000), count: lines.length };
}

/** Optional: set the two properties once, then delete this function (the token must not stay in the code). */
function setProps() {
  PropertiesService.getScriptProperties().setProperties({ LIFE_OS_URL: 'https://<your-life-os>.workers.dev', NEWS_PUSH_TOKEN: 'PASTE_TOKEN_HERE' });
}
