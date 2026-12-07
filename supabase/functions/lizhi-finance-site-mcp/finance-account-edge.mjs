const fail=code=>{throw Object.assign(new Error(code),{code})};
const codes=new Set(["ACCOUNTS_INVALID_ARGS","ACCOUNTS_NOT_FOUND","ACCOUNTS_VERSION_CONFLICT","ACCOUNTS_REQUEST_CONFLICT","ACCOUNTS_DELETED","ACCOUNTS_NOT_DELETED","ACCOUNTS_LINKED_ACTIVE","ACCOUNTS_FORBIDDEN","ACCOUNTS_BALANCE_OVERFLOW","ACCOUNTS_RESULT_LIMIT"]);
export async function executeFinanceAccount({db,owner},name,args){
 const list=name==="finance_account_list";let res;
 try{res=await db.rpc(list?"lizhi_finance_account_list":"lizhi_finance_account_write",list?{p_owner:owner,p_state:args.state}:{p_owner:owner,p_request_id:args.request_id,p_action:name.slice(16),p_account_id:args.account_id??null,p_expected_version:args.expected_version??null,p_fields:args.fields});}
 catch{fail(list?"ACCOUNTS_READ_FAILED":"ACCOUNTS_RESULT_UNCERTAIN")}
 if(res.error){if(codes.has(res.error.message))fail(res.error.message);if(["42883","PGRST202"].includes(res.error.code))fail("ACCOUNTS_SCHEMA_NOT_READY");fail(list?"ACCOUNTS_READ_FAILED":"ACCOUNTS_RESULT_UNCERTAIN")}
 if(list){if(!Array.isArray(res.data))fail("ACCOUNTS_INVALID_RESPONSE");return {source:"supabase_synced_snapshot",notice:"雲端同步快照",accounts:res.data,read_only:true}}
 const r=res.data;if(!r||r.request_id!==args.request_id||r.action!==name.slice(16)||!["applied","already_applied"].includes(r.status)||!r.account?.id||!Number.isSafeInteger(r.account.version)||r.account.version<1||(args.account_id&&r.account.id!==args.account_id))fail("ACCOUNTS_INVALID_RECEIPT");
 // Re-read using the same owner-scoped read model; do not repeat the mutation.
 let read;try{read=await db.rpc("lizhi_finance_account_list",{p_owner:owner,p_state:"all"})}catch{fail("ACCOUNTS_READBACK_FAILED")}
 const current=read.data?.find(a=>a.id===r.account.id);
 if(read.error||!current||!Number.isSafeInteger(current.version)||current.version<1||current.version<r.account.version||!["active","archived","deleted"].includes(current.state)||!Number.isSafeInteger(current.balance))fail("ACCOUNTS_READBACK_FAILED");
 return {...r,current_account:current,source:"supabase_synced_snapshot",notice:"雲端同步快照；帳戶設定已保存並讀回，不產生消費、轉帳或買賣。",read_back_verified:true,ledger_changed:false};
}
