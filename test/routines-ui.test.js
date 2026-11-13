import test from 'node:test';
import assert from 'node:assert/strict';
import { initRoutineUI } from '../public/routines.js';
function harness(api){
  const elements=new Map();
  class Element{
    constructor(){this.value='';this.textContent='';this.hidden=false;this.disabled=false;this.dataset={};this.children=[];this.listeners={};}
    append(...nodes){this.children.push(...nodes);}
    replaceChildren(){this.children=[];this.textContent='';}
    addEventListener(name,fn){this.listeners[name]=fn;}
    emit(name){return this.listeners[name]?.({preventDefault(){}});}
  }
  const get=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
  get('routineStatus').value='planned';get('routineCategory').value='personal';
  const originalDoc=globalThis.document,originalConfirm=globalThis.confirm;
  globalThis.document={getElementById:get,createElement:()=>new Element()};globalThis.confirm=()=>true;
  let locked=false;
  const ui=initRoutineUI({api,isLocked:()=>locked});
  return {ui,get,lock(){locked=true;ui.clear();},restore(){globalThis.document=originalDoc;globalThis.confirm=originalConfirm;}};
}
const day=(activity='PRIVATE ACTIVITY')=>({date:'2026-11-13',entries:[{id:'rtn_synthetic',activity,category:'study',status:'planned',entry_date:'2026-11-13',notes:'PRIVATE NOTE',version:1}],counts:{planned:1,done:0},limit:100,has_more:false});

test('Routine UI clears every private field immediately and fences a delayed load after logout',async()=>{
  let finish;const delayed=new Promise(resolve=>{finish=resolve;});
  const h=harness(async()=>delayed);
  try{
    const loading=h.ui.load();h.get('routineActivity').value='PRIVATE DRAFT';h.get('routineNotes').value='PRIVATE NOTE';
    h.lock();finish(day());await loading;
    assert.equal(h.get('routineActivity').value,'');assert.equal(h.get('routineNotes').value,'');
    assert.equal(h.get('routineList').children.length,0);assert.equal(h.get('routineSummary').textContent,'');
  }finally{h.restore();}
});

test('Routine UI cannot repaint or reload after an in-flight save outlives logout',async()=>{
  let finish,calls=0;const delayed=new Promise(resolve=>{finish=resolve;});
  const h=harness(async()=>{calls++;return delayed;});
  try{
    h.get('routineActivity').value='PRIVATE DRAFT';h.get('routineEntryDate').value='2026-11-13';
    const saving=h.get('routineForm').emit('submit');h.lock();
    finish({entry:{status:'planned',entry_date:'2026-11-13'},result:'saved'});await saving;
    assert.equal(calls,1);assert.equal(h.get('routineActivity').value,'');assert.equal(h.get('routineMessage').textContent,'');
    assert.equal(h.get('routineStatus').value,'planned');
  }finally{h.restore();}
});

test('Routine UI treats shared-API 409 payloads as errors and keeps a stable retry key',async()=>{
  const posts=[];const h=harness(async(path,options)=>{
    if(options?.method==='POST'){posts.push(options.body);return {error:'idempotency_conflict',message:'Request conflict'};}
    return day();
  });
  try{
    h.get('routineActivity').value='Read';h.get('routineEntryDate').value='2026-11-13';
    await h.get('routineForm').emit('submit');await h.get('routineForm').emit('submit');
    assert.equal(h.get('routineMessage').textContent,'Request conflict');
    assert.equal(h.get('routineActivity').value,'Read');
    assert.equal(posts[0].idempotency_key,posts[1].idempotency_key);
    assert.equal(posts[0].status,'planned');assert.equal(posts[0].occurred_at,null);
  }finally{h.restore();}
});

test('Routine UI discards an older response when a later date/refresh finishes first',async()=>{
  let finish,n=0;const first=new Promise(resolve=>{finish=resolve;});
  const h=harness(async()=>++n===1?first:day('NEW'));
  try{
    const loading=h.ui.load();await h.ui.load();finish(day('OLD'));await loading;
    const row=h.get('routineList').children[0];assert.equal(row.children[0].children[0].textContent,'NEW');
    assert.equal(h.get('routineList').children.length,1);
  }finally{h.restore();}
});
