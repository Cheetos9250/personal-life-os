import test from 'node:test';
import assert from 'node:assert/strict';
import { d1Store } from '../src/store.js';
import { makeD1 } from './d1shim.js';

const OWNER='synthetic-event-owner@example.test';
let n=0;
const auditAt='2026-11-13T01:00:00.000Z';
function addEvent(db,start,end,extra={}){
 const id='evt_fixture_'+(++n);
 db.raw.prepare(`INSERT INTO events
   (id,user_email,title,start,"end",schedule_type,created_by,created_at,updated_at,deleted_at)
   VALUES (?,?,?,?,?,?,'user',?,?,?)`)
 .run(id,extra.owner||OWNER,id,start,end,extra.schedule_type||'fixed',
      auditAt,auditAt,extra.deleted_at||null);
 return id;
}

test('Fixed-event conflict check compares UTC and Bangkok timestamps as actual instants',async()=>{
 const db=makeD1();
 try{
   // This real overlap is missed by lexicographic strings because the UTC
   // event is written under November 12 while the Bangkok proposal says 13.
   const overlap=addEvent(db,'2026-11-12T19:00:00Z','2026-11-12T20:00:00Z');
   const otherOwner=addEvent(db,'2026-11-12T19:00:00Z','2026-11-12T20:00:00Z',{owner:'other@example.test'});
   const flexible=addEvent(db,'2026-11-13T02:30:00+07:00','2026-11-13T03:15:00+07:00',{schedule_type:'flexible'});
   const deleted=addEvent(db,'2026-11-13T02:30:00+07:00','2026-11-13T03:15:00+07:00',{deleted_at:auditAt});
   const store=d1Store(db,OWNER);
   const found=await store.findConflicts('2026-11-13T02:30:00+07:00','2026-11-13T03:15:00+07:00');
   assert.deepEqual(found.map(x=>x.id),[overlap]);
   for(const id of [otherOwner,flexible,deleted])assert.ok(!found.some(x=>x.id===id));
 }finally{db.raw.close();}
});

test('Fixed-event conflict check uses half-open boundaries for adjacent times',async()=>{
 const db=makeD1();
 try{
   const before=addEvent(db,'2026-11-12T18:00:00Z','2026-11-12T19:00:00Z');
   const after=addEvent(db,'2026-11-13T03:00:00+07:00','2026-11-13T04:00:00+07:00');
   const overlap=addEvent(db,'2026-11-13T02:59:59+07:00','2026-11-13T03:30:00+07:00');
   const store=d1Store(db,OWNER);
   const conflicts=await store.findConflicts('2026-11-13T02:00:00+07:00','2026-11-13T03:00:00+07:00');
   assert.deepEqual(conflicts.map(x=>x.id),[overlap]);
   assert.ok(!conflicts.some(x=>x.id===before||x.id===after));
 }finally{db.raw.close();}
});
