// Separate THB balance snapshots from cash-flow transactions.
// No AI auto-writes. The user must choose an account and confirm every balance.
const reply=(data,status=200)=>new Response(JSON.stringify(data),{
  status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}
});
const fail=(status,error,message)=>reply({error,message},status);
const now=()=>new Date().toISOString();
const id=(prefix)=>prefix+"_"+crypto.randomUUID().replace(/-/g,"").slice(0,24);
const accountId=(s)=>/^acc_[a-f0-9]{24}$/.test(String(s||""));
const snapId=(s)=>/^bal_[a-f0-9]{24}$/.test(String(s||""));
const ALLOWED_KIND=new Set(["cash","bank","ewallet"]);

export function parseBalanceSatang(value) {
  if(!(typeof value==="string" || typeof value==="number")) return null;
  const s=String(value);
  // Decimal as a string: avoid IEEE754 money rounding. 0 is a valid balance.
  if(!/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(s)) return null;
  const [whole,frac=""]=s.split(".");
  const amount=Number(whole)*100+Number(frac.padEnd(2,"0"));
  return Number.isSafeInteger(amount)&&amount<=9999999999 ? amount:null;
}
const toAccount=(a)=>({
  ...a,
  balance_thb:a.balance_satang===null ? null:a.balance_satang/100,
  has_snapshot:a.balance_satang!==null,
});
const toSnapshot=(s)=>({ ...s,balance_thb:s.balance_satang/100 });
const logStmt=(db,email,action,entity_type,entity_id,detail)=>db.prepare(
  "INSERT INTO activity_log (id,user_email,at,actor,action,entity_type,entity_id,capture_id,detail_json) VALUES (?,?,?,?,?,?,?,?,?)"
).bind(id("log"),email,now(),"user",action,entity_type,entity_id,null,detail?JSON.stringify(detail):null);

export async function handleAccountsApi(db,email,method,p,body) {
  if(p[1]!=="accounts")return null;

  if(p.length===2 && method==="GET"){
    const rows=(await db.prepare(
      "SELECT a.id,a.name,a.kind,a.currency,a.created_at,"+
      "(SELECT s.balance_satang FROM account_balance_snapshots s WHERE s.user_email=a.user_email AND s.account_id=a.id AND s.deleted_at IS NULL ORDER BY s.observed_at DESC,s.rowid DESC LIMIT 1) AS balance_satang,"+
      "(SELECT s.observed_at FROM account_balance_snapshots s WHERE s.user_email=a.user_email AND s.account_id=a.id AND s.deleted_at IS NULL ORDER BY s.observed_at DESC,s.rowid DESC LIMIT 1) AS observed_at "+
      "FROM balance_accounts a WHERE a.user_email=? AND a.archived_at IS NULL ORDER BY a.created_at,a.id"
    ).bind(email).all()).results;
    // Partial balances are NOT current balances and cannot be treated as a bank ledger.
    const recorded=rows.filter(a=>a.balance_satang!==null);
    return reply({currency:"THB",accounts:rows.map(toAccount),known_total_thb:recorded.reduce((sum,a)=>sum+a.balance_satang,0)/100,
      known_account_count:recorded.length,account_count:rows.length,
      warning:"The last recorded balance may not be your current balance, and it is not adjusted by income or expenses automatically."});
  }
  if(p.length===2 && method==="POST"){
    const name=String(body?.name??"").trim();
    const kind=String(body?.kind??"");
    if(!name || name.length>60 || /[\u0000-\u001f\u007f]/.test(name))return fail(400,"invalid_name","Account name must be 1–60 characters.");
    if(!ALLOWED_KIND.has(kind) || (body?.currency && body.currency!=="THB"))
      return fail(400,"invalid_account_kind","Choose cash, bank or e-wallet (THB).");
    const count=await db.prepare("SELECT COUNT(*) AS n FROM balance_accounts WHERE user_email=? AND archived_at IS NULL").bind(email).first();
    if(count.n>=25)return fail(409,"too_many_accounts","You can create up to 25 accounts.");
    const account={id:id("acc"),name,kind,currency:"THB",created_at:now()};
    try {
      await db.batch([
        db.prepare("INSERT INTO balance_accounts(id,user_email,name,kind,currency,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
          .bind(account.id,email,name,kind,"THB",account.created_at,account.created_at),
        logStmt(db,email,"balance_account_created","balance_account",account.id,{kind}),
      ]);
    }catch(e){
      if(/UNIQUE|constraint/i.test(String(e?.message||e)))return fail(409,"duplicate_account","An account with this name already exists.");
      throw e;
    }
    return reply(account,201);
  }
  if(!accountId(p[2])) return fail(404,"not_found","Account not found.");
  const account=await db.prepare("SELECT * FROM balance_accounts WHERE id=? AND user_email=? AND archived_at IS NULL")
    .bind(p[2],email).first();
  if(!account)return fail(404,"not_found","Account not found.");

  if(p.length===3 && method==="DELETE"){
    if(body?.confirm!==true)return fail(428,"confirmation_required","Please confirm archiving the account.");
    const t=now();
    await db.batch([
      db.prepare("UPDATE balance_accounts SET archived_at=?,updated_at=? WHERE id=? AND user_email=? AND archived_at IS NULL").bind(t,t,p[2],email),
      logStmt(db,email,"balance_account_archived","balance_account",p[2],null),
    ]);
    return reply({account_id:p[2],status:"archived"});
  }

  if(p[3]==="snapshots" && p.length===4 && method==="GET"){
    const rows=(await db.prepare(
      "SELECT id,account_id,balance_satang,currency,observed_at,created_at,source "+
      "FROM account_balance_snapshots WHERE user_email=? AND account_id=? AND deleted_at IS NULL "+
      "ORDER BY observed_at DESC,rowid DESC LIMIT 50"
    ).bind(email,p[2]).all()).results;
    return reply({account_id:p[2],snapshots:rows.map(toSnapshot)});
  }
  if(p[3]==="snapshots" && p.length===4 && method==="POST"){
    if(body?.confirm!==true)return fail(428,"confirmation_required","Please confirm the balance before saving.");
    const balance=parseBalanceSatang(body?.amount_thb);
    if(balance===null)return fail(400,"invalid_amount","Balance must be in baht, not negative, with at most 2 decimals.");
    const key=String(body?.idempotency_key??"");
    if(!/^[\w.:-]{8,100}$/.test(key))return fail(400,"invalid_key","A duplicate-protection key is required.");
    const existing=await db.prepare("SELECT id,account_id,balance_satang,deleted_at FROM account_balance_snapshots WHERE user_email=? AND idempotency_key=?")
      .bind(email,key).first();
    if(existing) {
      if(existing.deleted_at)return fail(409,"snapshot_deleted","This entry was deleted. Please send a new request.");
      if(existing.account_id!==p[2]||existing.balance_satang!==balance)return fail(409,"idempotency_conflict","This request key was already used for a different balance.");
      return reply({id:existing.id,account_id:existing.account_id,balance_thb:balance/100,status:"already_recorded"});
    }
    const snap={id:id("bal"),account_id:p[2],balance_satang:balance,observed_at:now()};
    try{
      await db.batch([
        db.prepare("INSERT INTO account_balance_snapshots (id,user_email,account_id,balance_satang,currency,observed_at,created_at,source,idempotency_key) VALUES (?,?,?,?,?,?,?,?,?)")
          .bind(snap.id,email,p[2],balance,"THB",snap.observed_at,snap.observed_at,"manual",key),
        logStmt(db,email,"balance_snapshot_saved","balance_snapshot",snap.id,{account_id:p[2]}),
      ]);
    }catch(e){
      // A concurrent request with the same idempotency key must never create two snapshots.
      if(/UNIQUE|constraint/i.test(String(e?.message||e))){
        const existing=await db.prepare("SELECT id,account_id,balance_satang,deleted_at FROM account_balance_snapshots WHERE user_email=? AND idempotency_key=?").bind(email,key).first();
        if(existing && !existing.deleted_at && existing.account_id===p[2] && existing.balance_satang===balance)return reply({id:existing.id,account_id:p[2],balance_thb:balance/100,status:"already_recorded"});
        return fail(409,"idempotency_conflict","Duplicate request or conflicting data.");
      }
      throw e;
    }
    return reply({id:snap.id,account_id:p[2],balance_thb:balance/100,observed_at:snap.observed_at,status:"saved"},201);
  }
  if(p[3]==="snapshots" && p.length===5 && method==="DELETE"){
    if(!snapId(p[4]))return fail(404,"not_found","Balance entry not found.");
    if(body?.confirm!==true)return fail(428,"confirmation_required","Please confirm deleting the balance entry.");
    const snap=await db.prepare("SELECT id FROM account_balance_snapshots WHERE id=? AND account_id=? AND user_email=? AND deleted_at IS NULL")
      .bind(p[4],p[2],email).first();
    if(!snap)return fail(404,"not_found","Balance entry not found.");
    await db.batch([
      db.prepare("UPDATE account_balance_snapshots SET deleted_at=? WHERE id=? AND account_id=? AND user_email=? AND deleted_at IS NULL").bind(now(),p[4],p[2],email),
      logStmt(db,email,"balance_snapshot_deleted","balance_snapshot",p[4],{account_id:p[2]}),
    ]);
    return reply({id:p[4],status:"deleted"});
  }
  return fail(404,"not_found","Balance endpoint not found.");
}
