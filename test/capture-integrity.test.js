import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveDate } from '../src/core/dateResolver.js';
import { validateExtraction } from '../src/core/validate.js';
import { normalize } from '../src/core/normalize.js';
import { handleApi } from '../src/worker.js';
import { makeD1 } from './d1shim.js';

const NOW = '2026-11-13T10:00:00+07:00';
const item = (type, data) => ({ type, data, confidence: 0.99, evidence_span: String(data.amount ?? '') });
const extraction = (entry) => ({ schema_version: 'cap.v1', items: [entry] });
const issues = (type, data) => validateExtraction(extraction(item(type, data))).items[0].issues;

function api(db, method, path, body, deps = {}) {
  const url = new URL(path, 'http://localhost');
  const request = new Request(url, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'plos' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return handleApi(request, { DB: db, AUTH_MODE: 'dev', DEV_EMAIL: 'integrity@example.com', EXTRACT_MODE: 'rules' }, url, deps);
}

test('THB capture accepts every cent value without binary floating point rejection', () => {
  for (const whole of [0, 1, 10, 999, 999999]) {
    for (let cents = 0; cents < 100; cents++) {
      const amount = Number(`${whole}.${String(cents).padStart(2, '0')}`);
      if (amount === 0) continue;
      assert.deepEqual(issues('transaction', { direction: 'expense', amount }), [], String(amount));
    }
  }
  for (const amount of [0, -1, NaN, Infinity, 1000000, 0.001, 1.005, 0.1 + 0.2, '1.10']) {
    assert.ok(issues('transaction', { direction: 'expense', amount }).includes('amount invalid'), String(amount));
  }
});

test('explicit Thai dates reject impossible days and respect Gregorian/Buddhist leap years', () => {
  for (const phrase of ['31/2/2569', '29/2/2569', '31/4/2026', '0/11/2026', '1/13/2026']) {
    assert.equal(resolveDate(phrase, NOW), null, phrase);
    const task = normalize({ items: [item('task', { title: 'ส่งงานบัญชี', due_phrase: phrase })] }, { client_time: NOW }).items[0];
    assert.ok(task.missing_fields.includes('due'));
    assert.equal(task.data.due, undefined);
  }
  assert.deepEqual(resolveDate('29/2/2571', NOW).dates, ['2028-02-29']);
  assert.deepEqual(resolveDate('29/2/2000', NOW).dates, ['2000-02-29']);
  assert.equal(resolveDate('29/2/2100', NOW), null);
});

test('extraction rejects impossible dates and out-of-range times before saving or confirmation', () => {
  assert.ok(issues('transaction', { direction: 'expense', amount: 50, occurred_at: '2026-02-31' }).length);
  for (const due of ['2026-02-31', '2026-11-13T25:00:00+07:00', '2026-11-13T10:60:00+07:00', '2026-11-13T10:00:60+07:00']) {
    assert.ok(issues('task', { title: 'บัญชี', due }).length, due);
  }
  assert.deepEqual(issues('task', { title: 'บัญชี', due: '2028-02-29T23:59:59+07:00' }), []);
  assert.ok(issues('event', { title: 'เรียน', start: '2026-02-31T10:00:00+07:00', end: '2026-03-01T11:00:00+07:00' }).length);
});

test('decimal capture -> SQLite satang -> finance total, with idempotent replay', async () => {
  const db = makeD1();
  try {
    const body = { text: 'กาแฟ 10.12 บาท', idempotency_key: 'integrity-decimal-001', client_time: NOW };
    const deps = { extract: async () => extraction(item('transaction', { direction: 'expense', amount: 10.12, occurred_at: '2026-11-13', category: 'Drink' })) };
    const first = await api(db, 'POST', '/api/captures', body, deps);
    assert.equal(first.status, 200);
    const result = await first.json();
    assert.equal(result.items[0].status, 'saved');
    const replay = await api(db, 'POST', '/api/captures', body, deps);
    assert.deepEqual(await replay.json(), result);
    assert.deepEqual({ ...db.raw.prepare('SELECT amount_satang FROM transactions').get() }, { amount_satang: 1012 });
    assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM transactions').get().n, 1);
    const report = await api(db, 'GET', '/api/transactions?month=2026-11');
    assert.equal(report.status, 200);
    assert.equal((await report.json()).expense_thb, 10.12);
  } finally { db.raw.close(); }
});

test('malformed AI event remains recoverable in inbox; confirmation cannot bypass date checks', async () => {
  const db = makeD1();
  try {
    const response = await api(db, 'POST', '/api/captures', { text: 'เรียนบัญชี 31/2/2569', idempotency_key: 'integrity-date-001', client_time: NOW }, {
      extract: async () => extraction(item('event', { title: 'เรียนบัญชี', start: '2026-13-31T25:00:00+07:00' })),
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.items[0].status, 'needs_confirmation');
    const pending = result.items[0].pending_id;
    const inbox = await (await api(db, 'GET', '/api/inbox')).json();
    assert.ok(inbox.items[0].missing.includes('start'), 'UI must expose a start correction field');
    assert.ok(inbox.items[0].missing.includes('end'), 'UI must expose an end correction field');
    assert.equal((await api(db, 'POST', `/api/inbox/${pending}`, { action: 'confirm' })).status, 422);
    assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM events').get().n, 0);
    assert.equal(db.raw.prepare('SELECT text FROM captures').get().text, 'เรียนบัญชี 31/2/2569');
    const fixed = await api(db, 'POST', `/api/inbox/${pending}`, { action: 'confirm', data: { start: '2026-11-30T10:00:00+07:00', end: '2026-11-30T11:00:00+07:00' } });
    assert.equal(fixed.status, 200);
    assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM events').get().n, 1);
  } finally { db.raw.close(); }
});

test('manual task creation and editing reject invalid deadlines without changing stored data', async () => {
  const db = makeD1();
  try {
    const invalid = await api(db, 'POST', '/api/tasks', { title: 'ส่งงาน', due: '2026-02-31' });
    assert.equal(invalid.status, 400);
    assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM tasks').get().n, 0);
    const created = await api(db, 'POST', '/api/tasks', { title: 'ส่งงาน', due: '2026-11-30' });
    const task = await created.json();
    assert.equal(created.status, 201);
    const edit = await api(db, 'PATCH', `/api/tasks/${task.id}`, { due: '2026-11-30T24:00:00+07:00', title: 'changed' });
    assert.equal(edit.status, 400);
    const row = db.raw.prepare('SELECT title,due FROM tasks WHERE id=?').get(task.id);
    assert.equal(row.title, 'ส่งงาน');
    assert.equal(row.due, '2026-11-30');
    assert.equal((await api(db, 'PATCH', `/api/tasks/${task.id}`, { due: null })).status, 200);
    assert.equal(db.raw.prepare('SELECT due FROM tasks WHERE id=?').get(task.id).due, null);
  } finally { db.raw.close(); }
});
