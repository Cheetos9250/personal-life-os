import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EVENT_SQL,benchmarkTodayEvents } from '../scripts/today-event-query-benchmark.mjs';

test('Today event overlap uses indexed owner lookup and matches independent mixed-timezone oracle',()=>{
  const r=benchmarkTodayEvents({rows:8000,rounds:4});
  assert.equal(r.orderCorrect,true,JSON.stringify(r));
  assert.equal(r.ownerIndexUsed,true,JSON.stringify(r.queryPlan));
  assert.equal(r.matches,r.expectedMatches);
  assert.ok(r.matches>0);
  assert.ok(Number.isFinite(r.p95Ms)&&r.p95Ms>=0);
});
test('Today event benchmark is bounded and tracks real Worker event SQL',()=>{
  for(const args of [{rows:0},{rows:30001},{rows:5.5},{rounds:0},{rounds:100}]){
    assert.throws(()=>benchmarkTodayEvents(args),RangeError);
  }
  const worker=readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
  assert.ok(worker.includes(EVENT_SQL),'Keep benchmark SQL in sync with the actual Today query');
  assert.match(EVENT_SQL,/user_email=\?/);
  assert.match(EVENT_SQL,/julianday\(start\) < julianday\(\?\)/);
  assert.match(EVENT_SQL,/julianday\("end"\) > julianday\(\?\)/);
});
