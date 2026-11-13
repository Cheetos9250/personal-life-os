// Manual routine entries. Plans never become completed without explicit confirmation.
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{
  'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff',
}});
const fail=(status,error,message)=>reply({error,message},status);
const uid=prefix=>`${prefix}_${crypto.randomUUID().replace(/-/g,'').slice(0,24)}`;
const CATEGORIES=new Set(['personal','study','self_care','exercise','other']);
const validId=value=>/^rtn_[a-f0-9]{24}$/.test(String(value||''));
export const routineDay=now=>new Date(now.getTime()+7*3600000).toISOString().slice(0,10);
export function validRoutineDate(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
function validOccurrence(value,now){
  return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\+07:00$/.test(value)&&
    validRoutineDate(value.slice(0,10))&&Date.parse(value)<=now.getTime()+5*60000;
}
const toEntry=row=>({id:row.id,activity:row.activity,category:row.category,status:row.status,
  entry_date:row.entry_date,occurred_at:row.occurred_at,notes:row.notes,source_capture_id:row.source_capture_id,
  version:row.version,created_at:row.created_at,updated_at:row.updated_at});
const summary=row=>({status:row.status,entry_date:row.entry_date,occurred_at:row.occurred_at,version:row.version,deleted_at:row.deleted_at});
const get=(db,email,id)=>db.prepare('SELECT * FROM routine_entries WHERE user_email=? AND id=? AND deleted_at IS NULL').bind(email,id).first();
const audit=(db,email,op,id,action,at,detail)=>db.prepare(`INSERT INTO activity_log
  (id,user_email,at,actor,action,entity_type,entity_id,capture_id,detail_json)
  SELECT ?,?,?,'user',?,'routine',?,NULL,?
  WHERE EXISTS (SELECT 1 FROM routine_entries WHERE user_email=? AND id=? AND last_action_id=?)`)
  .bind(op,email,at,action,id,JSON.stringify(detail),email,id,op);

export async function handleRoutinesApi(db,email,method,p,body,url,{now=new Date()}={}){
  if(p[1]!=='routines')return null;
  if(p.length===2&&method==='GET'){
    const date=url.searchParams.get('date')||routineDay(now);
    if(!validRoutineDate(date))return fail(400,'invalid_date','เลือกวันที่ที่มีอยู่จริง');
    const rows=(await db.prepare(`SELECT * FROM routine_entries WHERE user_email=? AND deleted_at IS NULL AND
      ((status='planned' AND entry_date=?) OR (status='done' AND occurred_at>=? AND occurred_at<=?))
      ORDER BY status DESC,occurred_at DESC,created_at DESC,id LIMIT 101`)
      .bind(email,date,`${date}T00:00:00+07:00`,`${date}T23:59:59+07:00`).all()).results;
    const entries=rows.slice(0,100).map(toEntry);
    return reply({date,entries,has_more:rows.length>100,limit:100,
      counts:{planned:entries.filter(r=>r.status==='planned').length,done:entries.filter(r=>r.status==='done').length}});
  }
  if(p.length===2&&method==='POST'){
    if(body?.confirm!==true)return fail(428,'confirmation_required','ยืนยันรายการและสถานะก่อนบันทึก');
    const activity=typeof body.activity==='string'?body.activity.trim():'';
    const notes=body.notes==null?'':body.notes;
    if(!activity||activity.length>120||/[\u0000-\u001f\u007f]/.test(activity))return fail(400,'invalid_activity','ชื่อกิจกรรมต้องมี 1–120 ตัวอักษร');
    if(typeof notes!=='string'||notes.length>1000)return fail(400,'invalid_notes','หมายเหตุยาวได้ไม่เกิน 1,000 ตัวอักษร');
    if(!CATEGORIES.has(body.category)||!['planned','done'].includes(body.status))return fail(400,'invalid_routine','เลือกหมวดและสถานะกิจวัตร');
    if(!validRoutineDate(body.entry_date))return fail(400,'invalid_date','เลือกวันที่ที่มีอยู่จริง');
    const occurred=body.occurred_at??null;
    if(body.status==='planned'&&occurred!==null)return fail(400,'plan_has_completion','รายการวางแผนยังไม่มีเวลาทำเสร็จ');
    if(body.status==='done'&&(!validOccurrence(occurred,now)||occurred.slice(0,10)!==body.entry_date))
      return fail(400,'invalid_occurrence','ระบุเวลาที่ทำจริงให้ตรงกับวันที่ และไม่ใช่เวลาในอนาคต');
    const key=body.idempotency_key;
    if(typeof key!=='string'||!/^[\w.:-]{8,100}$/.test(key))return fail(400,'invalid_key','ต้องมีรหัสป้องกันการบันทึกซ้ำ');
    const captureId=body.source_capture_id??null;
    const request=JSON.stringify({activity,category:body.category,status:body.status,entry_date:body.entry_date,occurred_at:occurred,notes,source_capture_id:captureId});
    const replay=async()=>{
      const old=await db.prepare('SELECT * FROM routine_entries WHERE user_email=? AND idempotency_key=?').bind(email,key).first();
      if(!old)return null;
      if(old.deleted_at)return fail(409,'routine_deleted','รายการเดิมถูกลบแล้ว ใช้คำขอใหม่เมื่อจะบันทึกใหม่');
      if(old.request_json!==request)return fail(409,'idempotency_conflict','รหัสคำขอนี้ใช้กับข้อมูลอื่นแล้ว');
      return reply({entry:toEntry(old),result:'already_recorded'});
    };
    const prior=await replay();if(prior)return prior;
    if(captureId!==null){
      if(typeof captureId!=='string')return fail(400,'invalid_capture','ข้อมูลอ้างอิงไม่ถูกต้อง');
      const capture=await db.prepare('SELECT id FROM captures WHERE id=? AND user_email=?').bind(captureId,email).first();
      if(!capture)return fail(404,'capture_not_found','ไม่พบข้อความอ้างอิงของคุณ');
    }
    const id=uid('rtn'),op=uid('log'),at=now.toISOString();
    try{
      await db.batch([
        db.prepare(`INSERT INTO routine_entries
          (id,user_email,activity,category,status,entry_date,occurred_at,notes,source_capture_id,idempotency_key,request_json,last_action_id,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(id,email,activity,body.category,body.status,body.entry_date,occurred,notes,captureId,key,request,op,at,at),
        audit(db,email,op,id,'routine_created',at,{status:body.status,entry_date:body.entry_date,occurred_at:occurred}),
      ]);
    }catch(error){
      if(/UNIQUE/i.test(String(error?.message||error))){const prior=await replay();if(prior)return prior;}
      throw error;
    }
    const row=await get(db,email,id);
    if(!row)throw Error('routine_readback_failed');
    return reply({entry:toEntry(row),result:'saved'},201);
  }
  if(!validId(p[2])||p.length<3)return fail(404,'not_found','ไม่พบกิจวัตร');
  if(!((method==='DELETE'&&p.length===3)||(method==='POST'&&p.length===4&&['complete','reopen'].includes(p[3]))))
    return fail(405,'method_not_allowed','ไม่รองรับคำสั่งนี้');
  const row=await get(db,email,p[2]);if(!row)return fail(404,'not_found','ไม่พบกิจวัตร');
  if(body?.confirm!==true)return fail(428,'confirmation_required','ต้องยืนยันก่อนเปลี่ยนรายการ');
  if(!Number.isInteger(body.expected_version)||body.expected_version<1)return fail(400,'invalid_version','โหลดรายการล่าสุดก่อนแก้ไข');
  if(row.version!==body.expected_version)return fail(409,'version_conflict','รายการเปลี่ยนจากอีกเครื่องแล้ว กรุณาโหลดใหม่');
  const action=method==='DELETE'?'delete':p[3];
  if(action==='complete'&&row.status!=='planned')return fail(409,'already_done','รายการนี้บันทึกว่าทำแล้วอยู่แล้ว');
  if(action==='reopen'&&row.status!=='done')return fail(409,'already_planned','รายการนี้ยังเป็นแผนอยู่');
  if(action==='complete'&&!validOccurrence(body.occurred_at,now))return fail(400,'invalid_occurrence','ระบุเวลาทำจริง และไม่ใช่เวลาในอนาคต');
  const at=now.toISOString(),op=uid('log');
  const status=action==='complete'?'done':action==='reopen'?'planned':row.status;
  const occurred=action==='complete'?body.occurred_at:action==='reopen'?null:row.occurred_at;
  const deleted=action==='delete'?at:null;
  const result=await db.batch([
    db.prepare(`UPDATE routine_entries SET status=?,occurred_at=?,deleted_at=?,version=version+1,last_action_id=?,updated_at=?
      WHERE id=? AND user_email=? AND deleted_at IS NULL AND version=?`)
      .bind(status,occurred,deleted,op,at,row.id,email,row.version),
    audit(db,email,op,row.id,`routine_${action}`,at,{before:summary(row),after:{status,entry_date:row.entry_date,occurred_at:occurred,version:row.version+1,deleted_at:deleted}}),
  ]);
  if(result[0]?.meta?.changes!==1)return fail(409,'version_conflict','รายการเปลี่ยนจากอีกเครื่องแล้ว กรุณาโหลดใหม่');
  if(action==='delete')return reply({id:row.id,result:'deleted',version:row.version+1});
  const saved=await get(db,email,row.id);if(!saved)throw Error('routine_readback_failed');
  return reply({entry:toEntry(saved),result:action==='complete'?'completed':'reopened'});
}
