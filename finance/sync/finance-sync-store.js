(function(root,factory){
  "use strict";
  const api=factory(root);
  if(typeof module==="object"&&module.exports)module.exports=api;
  root.FinanceSyncStore=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(root){
  "use strict";
  const TABLE="lizhi_finance_records",MAX_PAYLOAD_BYTES=65536,KINDS=Object.freeze(["accounts","creditCards","categories","transactions"]);
  const FORBIDDEN_KEYS=new Set(["token","accesstoken","refreshtoken","password","secret","servicerole","authorization","audio","audioblob","base64","mediastream"]);
  class FinanceSyncStoreError extends Error{constructor(code,message,details={}){super(message);this.name="FinanceSyncStoreError";this.code=code;this.details=Object.freeze(details);}}
  function clientOf(client){const value=client||root.LizhiAuth?.client;if(!value?.from||!value?.auth?.getSession)throw new FinanceSyncStoreError("AUTH_REQUIRED","請先登入立之雲端庫。");return value;}
  async function currentUser(client){const {data,error}=await client.auth.getSession(),user=data?.session?.user;if(error||!user)throw new FinanceSyncStoreError("AUTH_REQUIRED","登入狀態已失效，請重新登入。");let accountSessionId=null;
    try{const p=data.session.access_token.split(".")[1].replace(/-/g,"+").replace(/_/g,"/");accountSessionId=JSON.parse(atob(p.padEnd(Math.ceil(p.length/4)*4,"="))).session_id;}catch{}
    return {...user,accountSessionId};}
  function kindOf(value){const kind=String(value||"");if(!KINDS.includes(kind))throw new FinanceSyncStoreError("INVALID_SYNC_KIND","不支援的 Finance sync 類型。",{kind});return kind;}
  function assertSafe(value,path="payload"){
    if(!value||typeof value!=="object")return;
    for(const [key,item] of Object.entries(value)){const normalized=key.replace(/[^a-z0-9]/gi,"").toLowerCase();if(FORBIDDEN_KEYS.has(normalized))throw new FinanceSyncStoreError("UNSAFE_SYNC_PAYLOAD",`Finance sync 不可包含 ${path}.${key}。`);assertSafe(item,`${path}.${key}`);}
  }
  const clone=value=>JSON.parse(JSON.stringify(value));
  function assertPayloadSize(payload){const bytes=new TextEncoder().encode(JSON.stringify(payload)).length;if(bytes>MAX_PAYLOAD_BYTES)throw new FinanceSyncStoreError("SYNC_PAYLOAD_TOO_LARGE","Finance sync 單筆資料超過安全大小限制。",{maxBytes:MAX_PAYLOAD_BYTES});}
  function normalizeLocalRow(kind,record,userId){
    const safeKind=kindOf(kind),payload=clone(record||{}),id=String(payload.id||"").trim();
    if(!id||id.length>160)throw new FinanceSyncStoreError("INVALID_RECORD_ID","Finance record id 格式不正確。");
    assertSafe(payload);assertPayloadSize(payload);const now=new Date().toISOString();
    return Object.freeze({user_id:userId,kind:safeKind,id,payload,created_at:payload.createdAt||now,updated_at:payload.updatedAt||payload.createdAt||now,deleted_at:payload.deletedAt||null});
  }
  function normalizeRemoteRow(row){
    const kind=kindOf(row?.kind),id=String(row?.id||"").trim(),payload=clone(row?.payload||{});if(!id)throw new FinanceSyncStoreError("INVALID_REMOTE_ROW","雲端 Finance record 缺少 id。");assertSafe(payload);assertPayloadSize(payload);
    return Object.freeze({kind,id,payload:{...payload,...(kind==="accounts"?{version:payload.version??1,accountDirty:false,accountRequestId:null,accountOwner:row.user_id||null}:{}),id,createdAt:payload.createdAt||row.created_at,updatedAt:payload.updatedAt||row.updated_at,deletedAt:row.deleted_at||payload.deletedAt||null},created_at:row.created_at,updated_at:row.updated_at,deleted_at:row.deleted_at||null});
  }
  async function list({client}={}){
    const db=clientOf(client),user=await currentUser(db);
    const {data,error}=await db.from(TABLE).select("user_id,kind,id,payload,created_at,updated_at,deleted_at").eq("user_id",user.id);
    if(error)throw new FinanceSyncStoreError("SYNC_PULL_FAILED","無法讀取 Finance 雲端資料。",{supabaseCode:String(error.code||"").slice(0,40)});
    if((await currentUser(db)).id!==user.id||(data||[]).some(row=>row.user_id!==user.id))throw new FinanceSyncStoreError("ACCOUNTS_IDENTITY_CHANGED","登入身分已變更，請重新同步。");
    const rows=(data||[]).map(normalizeRemoteRow);Object.defineProperty(rows,"ownerId",{value:user.id});return rows;
  }
  async function upsert(entries,{client}={}){
    if(!Array.isArray(entries)||!entries.length)return [];
    const db=clientOf(client),user=await currentUser(db),result=[];
    for(const entry of entries.filter(e=>e.kind==="accounts")){
      const r=entry.record;
      if(!user.accountSessionId)throw new FinanceSyncStoreError("ACCOUNTS_AUTH_REQUIRED","帳戶同步需要有效本人登入工作階段。");
      if(r.accountOwner!==user.id)throw new FinanceSyncStoreError("ACCOUNTS_OWNER_MISMATCH","帳戶本機歸屬不符，請先讀取本人雲端資料。");
      if(!r.accountRequestId)throw new FinanceSyncStoreError("ACCOUNTS_REQUEST_REQUIRED","帳戶異動缺少防重識別碼，請重新編輯。");
      const create=!r.version,keys=["name","type","bankName","last4","includeInAssets","archived",...(create?["initialBalance","currency"]:[])];
      const fields=Object.fromEntries(keys.filter(k=>r[k]!==undefined).map(k=>[k,r[k]]));
      const response=await db.rpc("lizhi_finance_account_browser_write",{p_request_id:r.accountRequestId,p_action:create?"sync_create":"sync_update",p_account_id:r.id,p_expected_version:create?null:r.version,p_fields:fields,p_session_id:user.accountSessionId});
      if(response.error)throw new FinanceSyncStoreError(/^ACCOUNTS_[A-Z_]+$/.test(response.error.message)?response.error.message:"ACCOUNTS_RESULT_UNCERTAIN","帳戶同步未完成，請保留原要求識別碼。");
      const receipt=response.data;
      if(!receipt||receipt.request_id!==r.accountRequestId||receipt.account?.id!==r.id||!["applied","already_applied"].includes(receipt.status))throw new FinanceSyncStoreError("ACCOUNTS_INVALID_RECEIPT","帳戶同步收據無效。");
      const read=await db.from(TABLE).select("user_id,kind,id,payload,created_at,updated_at,deleted_at").eq("user_id",user.id).eq("kind","accounts").eq("id",r.id).maybeSingle();
      if((await currentUser(db)).id!==user.id||read.error||!read.data||read.data.user_id!==user.id||read.data.id!==r.id||read.data.kind!=="accounts"||!Number.isSafeInteger(read.data.payload?.version)||read.data.payload.version<1||!Number.isSafeInteger(receipt.account.version)||read.data.payload.version<receipt.account.version)throw new FinanceSyncStoreError("ACCOUNTS_READBACK_FAILED","帳戶讀回未完成。");
      result.push(normalizeRemoteRow(read.data));
    }
    const rows=entries.filter(e=>e.kind!=="accounts").map(entry=>normalizeLocalRow(entry.kind,entry.record,user.id));
    if(rows.length){const {data,error}=await db.from(TABLE).upsert(rows,{onConflict:"user_id,kind,id"}).select("kind,id,updated_at,deleted_at");if(error)throw new FinanceSyncStoreError("SYNC_PUSH_FAILED","無法寫入 Finance 雲端資料。",{supabaseCode:String(error.code||"").slice(0,40)});result.push(...data||[]);}
    return result;
  }
  return Object.freeze({TABLE,MAX_PAYLOAD_BYTES,KINDS,FORBIDDEN_KEYS,FinanceSyncStoreError,assertSafe,assertPayloadSize,normalizeLocalRow,normalizeRemoteRow,list,upsert});
});
