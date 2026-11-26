// Manual account balance UI. Never adjust transaction income/expense with snapshots.
export function initBalanceUI({api,thb,esc,show,closeCapture,isLocked}) {
  const $=s=>document.querySelector(s);
  const K={cash:"Cash",bank:"Bank",ewallet:"E-wallet"};
  let key=null;
  const message=s=>{if(!isLocked())$("#balanceMessage").textContent=s;};
  const when=s=>new Date(s).toLocaleString("en-GB",{dateStyle:"short",timeStyle:"short"});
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
      '<button type="button" class="btn small quiet" data-balance-delete="'+esc(s.id)+'">Delete</button></li>'
    ).join("") : "<li>No balance history for this account yet</li>";
  }

  async function load() {
    const d=await request("/api/accounts");
    $("#balanceKnownTotal").textContent=d.known_account_count ? thb(d.known_total_thb) : "No data yet";
    $("#balanceKnownCount").textContent=String(d.known_account_count)+"/"+String(d.account_count);
    const now=$("#moneyNow");
    if(now){
      now.hidden=!d.known_account_count;
      if(d.known_account_count){
        const last=d.accounts.filter(a=>a.has_snapshot).map(a=>a.observed_at).sort().pop();
        $("#moneyNowValue").textContent=thb(d.known_total_thb);
        $("#moneyNowNote").textContent="Last recorded "+when(last)+(d.known_account_count<d.account_count?" · some accounts have no balance yet":"")+". Not adjusted by income or spending.";
      }
    }
    $("#balanceAccountList").innerHTML=d.accounts.length ? d.accounts.map(a=>
      '<li><span><strong>'+esc(a.name)+'</strong> <small>'+esc(K[a.kind]||a.kind)+'</small>'+
      '<small>'+ (a.has_snapshot ? "Last recorded "+esc(when(a.observed_at)) : "No balance yet")+'</small></span>'+
      '<b>'+(a.has_snapshot ? thb(a.balance_thb) : "–")+'</b>'+
      '<button type="button" class="btn small quiet" data-balance-archive="'+esc(a.id)+'">Archive</button></li>'
    ).join("") : "<li>No accounts yet. Add one below.</li>";
    const select=$("#balanceAccount"),prior=select.value;
    select.innerHTML='<option value="">Choose an account first</option>'+d.accounts.map(a=>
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
      message("Account added. Now record its balance.");
    }catch(err){message(err.message);}finally{button.disabled=false;}
  });

  $("#balanceSnapshotForm").addEventListener("submit",async e=>{
    e.preventDefault();
    const account=$("#balanceAccount").value,amount=$("#balanceAmount").value.trim();
    if(!account || !/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(amount)){
      message("Choose an account and enter a valid amount (at most 2 decimals).");return;
    }
    if(!confirm("Confirm a balance of "+thb(Number(amount))+" for the selected account?\nThis is not income or expense and does not touch your real bank."))return;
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
      message(r.status==="already_recorded" ? "Already recorded; no duplicate added" :
        "Balance recorded. Income and expenses are unchanged.");
      await load();
    }catch(err){message(err.message);}finally{button.disabled=false;}
  });
  $("#balanceHistory").addEventListener("click",async e=>{
    const button=e.target.closest?.("[data-balance-delete]");
    if(!button||button.disabled)return;
    const account=$("#balanceAccount").value;
    if(!account||!confirm("Delete this balance entry from Life OS? Your real bank does not change."))return;
    button.disabled=true;
    try{
      await request("/api/accounts/"+encodeURIComponent(account)+"/snapshots/"+encodeURIComponent(button.dataset.balanceDelete),{
        method:"DELETE",body:{confirm:true}
      });
      message("Balance entry deleted; an audit record is kept.");
      await load();
    }catch(err){message(err.message);button.disabled=false;}
  });
  $("#balanceAccountList").addEventListener("click",async e=>{
    const button=e.target.closest?.("[data-balance-archive]");
    if(!button||button.disabled)return;
    if(!confirm("Archive this account in Life OS? Its history stays in the export, and your real bank account is not closed."))return;
    button.disabled=true;
    try{
      await request("/api/accounts/"+encodeURIComponent(button.dataset.balanceArchive),{
        method:"DELETE",body:{confirm:true}
      });
      key=null;message("Account archived. Its history stays in the export.");
      await load();
    }catch(err){message(err.message);button.disabled=false;}
  });
  function clear() {
    key=null;
    if($("#moneyNow"))$("#moneyNow").hidden=true;
    for(const id of ["#balanceAccount","#balanceAmount","#balanceAccountName"])
      {const el=$(id);if(el)el.value="";}
  }
  function prefill(amount) {
    if(isLocked())return;
    closeCapture();
    show("finance");
    $("#balanceAmount").value=String(amount);
    key=null;
    message("Choose a valid account, then check and confirm this balance.");
  }
  return {load,clear,prefill};
}
