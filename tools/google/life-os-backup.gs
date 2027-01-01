/**
 * Life OS → Google Drive, once a week. Saves one JSON file with all Life OS data in the Drive folder
 * "Life OS backups" and keeps the newest 8. Money OS, Study OS and Clips OS data is NOT in it.
 * Only reads Life OS. How to get the data back: docs/DRIVE_BACKUP.md.
 *
 * Setup (personal Google account):
 *  1. script.google.com → New project → name it "Life OS - Backup" → paste this file → Save.
 *     Use a new project: do not paste it into the calendar or news script.
 *  2. Project Settings → Script properties:
 *       LIFE_OS_URL  = https://<your-life-os>.workers.dev
 *       BACKUP_TOKEN = the same value as the GitHub secret BACKUP_TOKEN (never paste it in chat)
 *  3. Choose setup → Run, and allow access. It makes the first backup, then one every Sunday around 03:00.
 *
 * If a run fails nothing is deleted, and Google emails you about the failed script.
 */
var FOLDER = 'Life OS backups';
var PREFIX = 'life-os-backup-';
var KEEP = 8;

function setup() {
  backup();
  stop();
  ScriptApp.newTrigger('backup').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(3).inTimezone('Asia/Bangkok').create();
  Logger.log('Trigger set: backup every Sunday.');
}
function stop() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'backup') ScriptApp.deleteTrigger(t); });
}

function backup() {
  var data = get_('');
  if (data.format !== 'plos-export-v1') throw new Error('Life OS sent something that is not a backup. Nothing was saved.');
  var rows = Object.keys(data).reduce(function (n, t) { return n + (Array.isArray(data[t]) && t !== 'activity_log' && t !== 'settings' ? data[t].length : 0); }, 0);
  if (!rows) throw new Error('Life OS sent an empty backup. Nothing was saved and the older files are untouched.');
  data.skin_photos.forEach(function (p) {
    var got = get_('?photo=' + encodeURIComponent(p.id));
    if (got.id !== p.id || !got.image) throw new Error('Life OS sent the wrong photo. Nothing was saved and the older files are untouched.');
    p.image = got.image;
  });
  var name = PREFIX + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd_HHmm') + '.json';
  var blob = Utilities.newBlob(JSON.stringify(data), 'application/json', name); // a blob: createFile(name, text, type) stops at 10 MB
  // shortcut: Apps Script handles at most 50 MB at a time (about 200 skin photos); put photos in their own files if this ever stops a run.
  if (blob.getBytes().length > 50 * 1024 * 1024) throw new Error('The backup is over 50 MB. Nothing was saved and the older files are untouched.');

  var folder = folder_();
  folder.createFile(blob);
  // Only files this script made, and only after the new one is saved. Drive keeps trashed files for 30 days.
  var files = [], it = folder.getFiles();
  while (it.hasNext()) { var f = it.next(); if (f.getName().indexOf(PREFIX) === 0) files.push(f); }
  files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  files.slice(KEEP).forEach(function (f) { f.setTrashed(true); });
  Logger.log('Saved ' + name + ': ' + rows + ' rows, ' + data.skin_photos.length + ' photos, ' + Math.ceil(blob.getBytes().length / 1024) + ' KB.');
}

function get_(query) {
  var props = PropertiesService.getScriptProperties(), url = props.getProperty('LIFE_OS_URL'), token = props.getProperty('BACKUP_TOKEN');
  if (!url || !token) throw new Error('Set the Script properties LIFE_OS_URL and BACKUP_TOKEN first.');
  var res = UrlFetchApp.fetch(url.replace(/\/+$/, '') + '/api/backup-export' + query, { headers: { Authorization: 'Bearer ' + token }, followRedirects: false, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('Life OS answered HTTP ' + res.getResponseCode() + '. Nothing was saved and the older files are untouched.');
  return JSON.parse(res.getContentText('UTF-8'));
}

/** The folder this script made, found by id: a folder with the same name that someone shared with you is never used. */
function folder_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('BACKUP_FOLDER_ID');
  if (id) { try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { Logger.log('The old backup folder is gone; making a new one.'); } }
  var made = DriveApp.createFolder(FOLDER);
  props.setProperty('BACKUP_FOLDER_ID', made.getId());
  return made;
}
