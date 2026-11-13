#!/usr/bin/env node
// Synthetic, local-only SQLite benchmark. Never touches remote D1 or private data.
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';

export const EVENT_SQL = 'SELECT id,title,start,"end",schedule_type,location,created_by,inferred_fields FROM events WHERE user_email=? AND deleted_at IS NULL AND julianday(start) < julianday(?) AND julianday("end") > julianday(?) ORDER BY julianday(start)';
const OWNER = 'owner@example.test', DAY_START = '2026-11-13T00:00:00+07:00';
const DAY_END = '2026-11-14T00:00:00+07:00';

export function benchmarkTodayEvents({rows=6000, rounds=12}={}) {
  if (!Number.isSafeInteger(rows)||rows<10||rows>30000||
      !Number.isSafeInteger(rounds)||rounds<1||rounds>30) throw new RangeError('Invalid synthetic benchmark size');
  const db=new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE events (id TEXT PRIMARY KEY,user_email TEXT NOT NULL,title TEXT NOT NULL,start TEXT NOT NULL,"end" TEXT NOT NULL,schedule_type TEXT,location TEXT,created_by TEXT,inferred_fields TEXT,deleted_at TEXT);CREATE INDEX events_start ON events(user_email,start)');
    const insert=db.prepare('INSERT INTO events(id,user_email,title,start,"end",created_by,deleted_at) VALUES(?,?,?,?,?,?,?)');
    const expected=new Set();
    db.exec('BEGIN');
    for(let i=0;i<rows;i++){
      const owner=i%4===0?OWNER:'other@example.test',day=String(i%27+1).padStart(2,'0');
      const hour=String(i%24).padStart(2,'0'),offset=i%2===0;
      const start='2026-11-'+day+'T'+hour+':00:00'+(offset?'+07:00':'Z');
      const endMs=Date.parse(start)+(30+i%180)*60000;
      const end=offset?new Date(endMs+7*3600000).toISOString().slice(0,19)+'+07:00':new Date(endMs).toISOString();
      const id='synthetic_'+i,deleted=i%31===0?'2026-11-14T00:00:00Z':null;
      insert.run(id,owner,id,start,end,'user',deleted);
      if(owner===OWNER&&!deleted&&Date.parse(start)<Date.parse(DAY_END)&&Date.parse(end)>Date.parse(DAY_START)) expected.add(id);
    }
    db.exec('COMMIT');
    const stmt=db.prepare(EVENT_SQL);
    const plan=db.prepare('EXPLAIN QUERY PLAN '+EVENT_SQL).all(OWNER,DAY_END,DAY_START).map(r=>r.detail);
    const samples=[];
    let actual=[];
    for(let n=0;n<rounds;n++){
      const start=performance.now();
      actual=stmt.all(OWNER,DAY_END,DAY_START);
      samples.push(performance.now()-start);
    }
    const ids=new Set(actual.map(x=>x.id));
    const orderCorrect=ids.size===expected.size&&[...expected].every(id=>ids.has(id))&&
      actual.every((x,i)=>i===0||Date.parse(actual[i-1].start)<=Date.parse(x.start));
    samples.sort((a,b)=>a-b);
    return {rows,rounds,matches:actual.length,expectedMatches:expected.size,orderCorrect,
      ownerIndexUsed:plan.some(x=>/SEARCH events USING INDEX events_start \(user_email=\?\)/.test(x)),
      queryPlan:plan,medianMs:samples[Math.floor((rounds-1)/2)],p95Ms:samples[Math.ceil(.95*rounds)-1]};
  } finally { db.close(); }
}

if(process.argv[1]?.endsWith('/today-event-query-benchmark.mjs')){
  const result=benchmarkTodayEvents();
  console.log('Synthetic local Today events:',JSON.stringify(result));
  if(!result.orderCorrect||!result.ownerIndexUsed)process.exitCode=1;
}
