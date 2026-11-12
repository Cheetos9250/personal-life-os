// Manual account balance UI. Never adjust transaction income/expense with snapshots.
export function initBalanceUI({api,thb,esc,show,closeCapture,isLocked}) {
  const $=s=>document.querySelector(s);
  const K={cash:"เงินสด",bank:"ธนาคาร",ewallet:"กระเป๋าเงิน"};
  let key=null;
  const message=s=>{if(!isLocked())$("#balanceMessage").textContent=s;};
  const when=s=>new Date(s).toLocaleString("th-TH",{dateStyle:"short",timeStyle:"short"});
  // The shared API client keeps HTTP 409 for capture-pending semantics.
  // Account-specific 409 replies are errors, never successes.
  async function request(path,opts) {
    const result=await api(path,opts);
    if(result?.error)throw new Error(result.message || result.error);
    return result;
  }

  async function history() {
    const account=$("#balanceAccount").value;
    if(!account){$("#balanceHistory").replaceChildren();return;}
    const d=await request("/api/accounts/"+encodeURIComponent(account)+"/snapshots");
    if($("#balanceAccount").value!==account)return;
    $("#balanceHistory").innerHTML=d.snapshots.length ? d.snapshots.map(s=>
      '<li><span>'+esc(when(s.observed_at))+'</span><b>'+thb(s.balance_thb)+'</b>'+
      '<button type="button" class="btn small quiet" data-balance-delete="'+esc(s.id)+'">ลบ</button></li>'
    ).join("") : "<li>ยังไม่มีประวัติยอดคงเหลือในบัญชีนี้</li>";
  }

  async function load() {
    const d=await request("/api/accounts");
    $("#balanceKnownTotal").textContent=d.known_account_count ? thb(d.known_total_thb) : "ยังไม่มีข้อมูล";
    $("#balanceKnownCount").textContent=String(d.known_account_count)+"/"+String(d.account_count);
    $("#balanceAccountList").innerHTML=d.accounts.length ? d.accounts.map(a=>
      '<li><span><strong>'+esc(a.name)+'</strong> <small>'+esc(K[a.kind]||a.kind)+'</small>'+
      '<small>'+ (a.has_snapshot ? "บันทึกล่าสุด "+esc(when(a.observed_at)) : "ยังไม่มีข้อมูลยอด")+'</small></span>'+
      '<b>'+(a.has_snapshot ? thb(a.balance_thb) : "–")+'</b>'+
      '<button type="button" class="btn small quiet" data-balance-archive="'+esc(a.id)+'">เก็บบัญชี</button></li>'
    ).join("") : "<li>ยังไม่มีบัญชี เพิ่มบัญชีด้านล่างได้เลย</li>";
    const select=$("#balanceAccount"),prior=select.value;
    select.innerHTML='<option value="">เลือกบัญชีก่อน</option>'+d.accounts.map(a=>
      '<option value="'+esc(a.id)+'">'+esc(a.name)+" ("+esc(K[a.kind]||a.kind)+")</option>"
    ).join("");
    if(d.accounts.some(a=>a.id===prior))select.value=prior;
    if(select.value)await history();else $("#balanceHistory").replaceChildren();
  }

  $("#balanceAccount").addEventListener("change",()=>{
    key=null;
    history().catch(e=>message(e.message));
  });
  $("#balanceAccountForm").addEventListener("submit",async e=>{
    e.preventDefault();
    const button=e.currentTarget.querySelector('button[type="submit"]');
    if(button.disabled)return;
    button.disabled=true;
    try{
      const account=await request("/api/accounts",{method:"POST",body:{
        name:$("#balanceAccountName").value.trim(),kind:$("#balanceAccountKind").value
      }});
      $("#balanceAccountName").value="";
      await load();
      $("#balanceAccount").value=account.id;
      await history();
      message("เพิ่มบัญชีแล้ว กรุณาบันทึกยอดคงเหลือของบัญชี");
    }catch(err){message(err.message);}finally{button.disabled=false;}
  });

  $("#balanceSnapshotForm").addEventListener("submit",async e=>{
    e.preventDefault();
    const account=$("#balanceAccount").value,amount=$("#balanceAmount").value.trim();
    if(!account || !/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(amount)){
      message("กรุณาเลือกบัญชีและกรอกยอดเงินที่ถูกต้อง (ทศนิยมไม่เกิน 2 ตำแหน่ง)");return;
    }
    if(!confirm("ยืนยันยอดคงเหลือ "+thb(Number(amount))+" ให้บัญชีที่เลือก?\nไม่ใช่รายรับรายจ่ายและไม่กระทบธนาคารจริง"))return;
    const button=e.currentTarget.querySelector('button[type="submit"]');
    if(button.disabled)return;
    if(!key)key=crypto.randomUUID(); // keep key after unknown network outcome
    button.disabled=true;
    try {
      const r=await request("/api/accounts/"+encodeURIComponent(account)+"/snapshots",{
        method:"POST",body:{amount_thb:amount,confirm:true,idempotency_key:key}
      });
      key=null;
      $("#balanceAmount").value="";
      message(r.status==="already_recorded" ? "บันทึกไว้ก่อนแล้ว ไม่เพิ่มรายการซ้ำ" :
        "บันทึกยอดคงเหลือเรียบร้อย ไม่เปลี่ยนยอดรายรับหรือรายจ่าย");
      await load();
    }catch(err){message(err.message);}finally{button.disabled=false;}
  });
  $("#balanceHistory").addEventListener("click",async e=>{
    const button=e.target.closest?.("[data-balance-delete]");
    if(!button||button.disabled)return;
    const account=$("#balanceAccount").value;
    if(!account||!confirm("ลบประวัติยอดนี้จาก Life OS หรือไม่? ธนาคารจริงไม่เปลี่ยน"))return;
    button.disabled=true;
    try{
      await request("/api/accounts/"+encodeURIComponent(account)+"/snapshots/"+encodeURIComponent(button.dataset.balanceDelete),{
        method:"DELETE",body:{confirm:true}
      });
      message("ลบประวัติยอดแล้ว และเก็บหลักฐานไว้");
      await load();
    }catch(err){message(err.message);button.disabled=false;}
  });
  $("#balanceAccountList").addEventListener("click",async e=>{
    const button=e.target.closest?.("[data-balance-archive]");
    if(!button||button.disabled)return;
    if(!confirm("เก็บบัญชีนี้ออกจาก Life OS? ประวัติยังอยู่ในไฟล์ส่งออก และไม่ได้ปิดบัญชีธนาคารจริง"))return;
    button.disabled=true;
    try{
      await request("/api/accounts/"+encodeURIComponent(button.dataset.balanceArchive),{
        method:"DELETE",body:{confirm:true}
      });
      key=null;message("เก็บบัญชีแล้ว ประวัติยังอยู่ในไฟล์ส่งออก");
      await load();
    }catch(err){message(err.message);button.disabled=false;}
  });
  function clear() {
    key=null;
    for(const id of ["#balanceAccount","#balanceAmount","#balanceAccountName"])
      {const el=$(id);if(el)el.value="";}
  }
  function prefill(amount) {
    if(isLocked())return;
    closeCapture();
    show("finance");
    $("#balanceAmount").value=String(amount);
    key=null;
    message("เลือกบัญชีให้ถูกต้อง แล้วกดตรวจและยืนยันยอดนี้");
  }
  return {load,clear,prefill};
}
