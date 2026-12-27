// watchMail in the Apps Script: sync once per new Classroom email, and retry when a run is busy.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

test("watchMail syncs only for a newer email and retries after a busy run", () => {
  const props = {};
  let mail = 0, runs = 0, busy = false;
  const ctx = {
    GmailApp: { search: () => (mail ? [{ getLastMessageDate: () => new Date(mail) }] : []) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
  };
  vm.runInNewContext(readFileSync(new URL("../tools/google/classroom-course-sync.gs", import.meta.url), "utf8"), ctx);
  ctx.syncNow = () => { if (busy) return false; runs++; };
  ctx.watchMail(); assert.equal(runs, 0);          // no mail
  mail = 1000; ctx.watchMail(); ctx.watchMail(); assert.equal(runs, 1);
  mail = 2000; busy = true; ctx.watchMail(); assert.equal(runs, 1);
  busy = false; ctx.watchMail(); assert.equal(runs, 2);
});

test("a file with the same name and size is not copied again", () => {
  const props = {}, copied = [];
  const inFolder = { "book.pdf": [500] };
  const ctx = {
    console: { log() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    DriveApp: { getFileById: (id) => ({ getSize: () => (id === "new" ? 900 : 500), makeCopy: (t) => { copied.push(t); return { setDescription() {}, getId: () => "c" }; } }) },
  };
  vm.runInNewContext(readFileSync(new URL("../tools/google/classroom-course-sync.gs", import.meta.url), "utf8"), ctx);
  ctx.DRY = false;
  const folder = { getFilesByName: (n) => { const sizes = [...(inFolder[n] ?? [])]; return { hasNext: () => sizes.length > 0, next: () => { const s = sizes.shift(); return { getSize: () => s }; } }; } };
  const post = (id) => ctx.handleMaterial_({ driveFile: { driveFile: { id, title: "book.pdf" } } }, "post", folder, "course");
  post("same"); assert.deepEqual(copied, []);
  post("new"); assert.deepEqual(copied, ["book.pdf"]);    // same name, other content
});
