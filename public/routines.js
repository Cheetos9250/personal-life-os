// Manual My Life journal. No persistent drafts, automatic completion or AI writes.
export function initRoutineUI({api,isLocked}){
  const $=id=>document.getElementById(id);
  const CATEGORIES={personal:'ชีวิตประจำวัน',study:'การเรียน',self_care:'ดูแลตัวเอง',exercise:'ออกกำลังกาย',other:'อื่น ๆ'};
  const bkkNow=()=>new Date(Date.now()+7*3600000).toISOString().slice(0,16);
  let epoch=0,sequence=0,submission=null,saving=false;
  const active=token=>token===epoch&&!isLocked();
  const message=text=>{$('routineMessage').textContent=text;};
  const checked=async(path,options)=>{
    const result=await api(path,options);
    // Shared api() intentionally returns 409 for Capture; mutations here must
    // still treat a conflict as a failure, never claim that a routine was saved.
    if(result?.error)throw Object.assign(new Error(result.message||result.error),{code:result.error});
    return result;
  };
  const updateStatus=()=>{
    const done=$('routineStatus').value==='done';
    $('routineOccurrenceField').hidden=!done;
    $('routineOccurred').required=done;
    $('routineSubmit').textContent=done?'ยืนยันว่าทำแล้ว':'บันทึกแผน';
    if(done&&!$('routineOccurred').value)$('routineOccurred').value=bkkNow();
  };
  const makeButton=(text,action,row)=>{
    const button=document.createElement('button');button.type='button';button.className='btn small quiet';
    button.textContent=text;button.dataset.routineAction=action;button.dataset.routineId=row.id;
    button.addEventListener('click',()=>mutate(row,action,button));return button;
  };
  function render(data){
    $('routineDate').value=data.date;
    $('routineSummary').textContent=`ทำแล้ว ${data.counts.done} · วางแผน ${data.counts.planned} (รายการที่แสดง)`;
    $('routineEmpty').hidden=data.entries.length>0;
    $('routineLimit').hidden=!data.has_more;
    $('routineLimit').textContent=data.has_more?`แสดง ${data.limit} รายการแรก จำนวนด้านบนเป็นเฉพาะรายการที่แสดง`:'';
    for(const entry of data.entries){
      const li=document.createElement('li');li.dataset.routineId=entry.id;
      const body=document.createElement('div');body.className='body';
      const name=document.createElement('div');name.className='name';name.textContent=entry.activity;
      const meta=document.createElement('div');meta.className='why';
      meta.textContent=`${entry.status==='done'?'ทำแล้ว':'วางแผน'} · ${CATEGORIES[entry.category]||entry.category} · ${entry.status==='done'?entry.occurred_at.slice(0,16).replace('T',' '):entry.entry_date}`;
      body.append(name,meta);
      if(entry.notes){const notes=document.createElement('div');notes.className='routine-notes';notes.textContent=entry.notes;body.append(notes);}
      li.append(body);
      const actions=document.createElement('div');actions.className='routine-actions';
      actions.append(entry.status==='planned'?makeButton('ทำแล้วตอนนี้','complete',entry):makeButton('กลับเป็นแผน','reopen',entry),makeButton('ลบ','delete',entry));
      li.append(actions);$('routineList').append(li);
    }
  }
  async function load(){
    const token=epoch,request=++sequence;
    $('routineList').replaceChildren();$('routineSummary').textContent='กำลังโหลด…';
    $('routineEmpty').hidden=true;$('routineLimit').hidden=true;
    $('routineRefresh').disabled=true;
    const date=$('routineDate').value||bkkNow().slice(0,10);
    try{
      const data=await checked(`/api/routines?date=${encodeURIComponent(date)}`);
      if(!active(token)||request!==sequence)return;
      render(data);
      if(!$('routineEntryDate').value)$('routineEntryDate').value=data.date;
    }catch(error){
      if(!active(token)||request!==sequence)return;
      $('routineSummary').textContent='โหลดรายการไม่สำเร็จ';message('ยังโหลดกิจวัตรไม่ได้ กรุณาลองใหม่เมื่อออนไลน์');
    }finally{if(active(token)&&request===sequence)$('routineRefresh').disabled=false;}
  }
  async function mutate(entry,action,button){
    if(isLocked()||button.disabled)return;
    const occurred=`${bkkNow()}:00+07:00`;
    const prompt=action==='complete'?`ยืนยันว่าทำ “${entry.activity}” แล้ว ณ ${occurred.slice(0,16).replace('T',' ')} (เวลาไทย)?`
      :action==='reopen'?`กลับ “${entry.activity}” เป็นแผนวันที่ ${entry.entry_date}? ประวัติการแก้ไขจะถูกเก็บไว้`
      :`ลบ “${entry.activity}” จากรายการ? ระบบยังเก็บประวัติการลบ`;
    if(!confirm(prompt))return;
    const token=epoch;button.disabled=true;
    try{
      const result=await checked(`/api/routines/${entry.id}${action==='delete'?'':'/'+action}`,{method:action==='delete'?'DELETE':'POST',body:{confirm:true,expected_version:entry.version,...(action==='complete'?{occurred_at:occurred}:{})}});
      if(!active(token))return;
      if(result.entry)$('routineDate').value=result.entry.status==='done'?result.entry.occurred_at.slice(0,10):result.entry.entry_date;
      await load();if(active(token))message(action==='complete'?'บันทึกว่าทำแล้ว':action==='reopen'?'กลับเป็นแผนแล้ว':'ลบรายการแล้ว');
    }catch(error){if(active(token)){await load();if(active(token))message(error.message||'แก้ไขรายการไม่สำเร็จ');}}
    finally{if(active(token))button.disabled=false;}
  }
  $('routineForm').addEventListener('submit',async event=>{
    event.preventDefault();if(isLocked()||saving)return;
    const status=$('routineStatus').value;
    const fields={activity:$('routineActivity').value.trim(),category:$('routineCategory').value,status,
      entry_date:$('routineEntryDate').value,occurred_at:status==='done'?`${$('routineOccurred').value}:00+07:00`:null,
      notes:$('routineNotes').value,confirm:true};
    if(status==='done'&&!confirm(`ยืนยันว่าทำ “${fields.activity}” แล้วตามวันเวลาที่ระบุ?`))return;
    const fingerprint=JSON.stringify(fields);
    if(!submission||submission.fingerprint!==fingerprint)submission={fingerprint,key:crypto.randomUUID()};
    const token=epoch;saving=true;$('routineSubmit').disabled=true;message('กำลังบันทึก…');
    try{
      const result=await checked('/api/routines',{method:'POST',body:{...fields,idempotency_key:submission.key}});
      if(!active(token))return;
      submission=null;$('routineActivity').value='';$('routineNotes').value='';$('routineStatus').value='planned';
      $('routineOccurred').value='';updateStatus();
      $('routineDate').value=result.entry.status==='done'?result.entry.occurred_at.slice(0,10):result.entry.entry_date;
      await load();if(active(token))message(result.entry.status==='done'?'บันทึกว่าทำแล้ว':'บันทึกแผนแล้ว ยังไม่นับว่าทำเสร็จ');
    }catch(error){if(active(token))message(error.message||'บันทึกไม่สำเร็จ ลองส่งข้อมูลเดิมอีกครั้งได้');}
    finally{if(active(token)){saving=false;$('routineSubmit').disabled=false;}}
  });
  $('routineStatus').addEventListener('change',updateStatus);
  $('routineRefresh').addEventListener('click',()=>{message('');load();});
  $('routineDate').addEventListener('change',()=>{message('');load();});
  function clear(){
    epoch++;sequence++;submission=null;saving=false;
    for(const id of ['routineActivity','routineNotes','routineDate','routineEntryDate','routineOccurred'])$(id).value='';
    $('routineStatus').value='planned';$('routineCategory').value='personal';
    for(const id of ['routineList','routineSummary','routineMessage','routineLimit'])$(id).replaceChildren();
    $('routineEmpty').hidden=true;$('routineLimit').hidden=true;
    $('routineSubmit').disabled=false;$('routineRefresh').disabled=false;updateStatus();
  }
  updateStatus();
  return {load,clear};
}
