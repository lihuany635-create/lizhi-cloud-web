/* Holdings cloud sync: owner-scoped two-way merge with public.lizhi_finance_holdings (newer updatedAt wins).
   Notes never leave the device. Lets the ChatGPT finance MCP read holdings. */
(function(root,factory){
  "use strict";
  const isNode=typeof module==="object"&&module.exports;
  const api=factory(isNode?require("./holdings-domain.js"):root.FinanceHoldingsDomain);
  if(isNode)module.exports=api;
  root.FinanceHoldingsCloudSync=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(Domain){
  "use strict";
  const TABLE="lizhi_finance_holdings";
  const FIELDS="id,user_id,code,name,shares,avg_cost,created_at,updated_at,deleted_at";
  const error=(code,cause)=>Object.assign(new Error(code),{code,cause});
  const time=value=>{const t=Date.parse(value||"");return Number.isFinite(t)?t:0;};

  function toRemote(record,userId){
    const valid=Domain.validateHolding(record);
    return {user_id:userId,id:String(record.id),code:valid.code,name:valid.name,shares:valid.shares,avg_cost:valid.avgCost,
      created_at:record.createdAt,updated_at:record.updatedAt,deleted_at:record.deletedAt||null};
  }
  function fromRemote(row,userId){
    if(!row||row.user_id!==userId)throw error("HOLDINGS_REMOTE_OWNER_MISMATCH");
    const valid=Domain.validateHolding({code:row.code,shares:String(row.shares),avgCost:String(Number(row.avg_cost)),name:row.name});
    return {id:String(row.id),code:valid.code,name:valid.name,shares:valid.shares,avgCost:valid.avgCost,
      createdAt:new Date(row.created_at).toISOString(),updatedAt:new Date(row.updated_at).toISOString(),...(row.deleted_at?{deletedAt:new Date(row.deleted_at).toISOString()}:{})};
  }
  function classify(err){
    const code=String(err?.code||""),msg=String(err?.message||"");
    if(code==="42P01"||code==="PGRST205"||/does not exist|schema cache/i.test(msg))return "HOLDINGS_CLOUD_NOT_ENABLED";
    if(code==="42501"||/permission|row-level security/i.test(msg))return "HOLDINGS_CLOUD_FORBIDDEN";
    return "HOLDINGS_CLOUD_FAILED";
  }

  // Pure merge plan: what to push to the cloud and what to apply locally.
  function plan(localRows,remoteRows){
    const remote=new Map(remoteRows.map(r=>[r.id,r])),local=new Map(localRows.map(r=>[r.id,r]));
    const push=[],pull=[];
    for(const row of localRows){const other=remote.get(row.id);if(!other||time(row.updatedAt)>time(other.updatedAt))push.push(row);}
    for(const row of remoteRows){const other=local.get(row.id);if(!other||time(row.updatedAt)>time(other.updatedAt))pull.push(row);}
    return {push,pull};
  }

  function create({store,client}={}){
    const db=()=>{const c=client||globalThis.LizhiAuth?.client;if(!c?.from||!c?.auth?.getUser)throw error("HOLDINGS_AUTH_REQUIRED");return c;};
    let running=null;
    async function syncOnce(){
      const c=db();
      const {data:userData,error:userErr}=await c.auth.getUser();
      const userId=userData?.user?.id;
      if(userErr||!userId)throw error("HOLDINGS_AUTH_REQUIRED");
      const {data,error:readErr}=await c.from(TABLE).select(FIELDS).eq("user_id",userId).limit(1000);
      if(readErr)throw error(classify(readErr),readErr);
      const remoteRows=[];
      for(const row of data||[]){try{remoteRows.push(fromRemote(row,userId));}catch(e){if(e.code==="HOLDINGS_REMOTE_OWNER_MISMATCH")throw e;}}
      const localRows=(await store.allRaw()).filter(r=>r&&r.id&&r.code);
      const {push,pull}=plan(localRows,remoteRows);
      for(const row of pull)await store.applyRemote(row);
      if(push.length){
        const payload=push.map(r=>toRemote(r,userId));
        const {error:writeErr}=await c.from(TABLE).upsert(payload,{onConflict:"user_id,id"});
        if(writeErr)throw error(classify(writeErr),writeErr);
      }
      return {ok:true,pushed:push.length,pulled:pull.length,at:new Date().toISOString()};
    }
    function sync(){
      if(!running)running=syncOnce().catch(err=>({ok:false,code:err.code||"HOLDINGS_CLOUD_FAILED"})).finally(()=>{running=null;});
      return running;
    }
    return Object.freeze({sync});
  }
  const messages=Object.freeze({
    HOLDINGS_AUTH_REQUIRED:"未登入，持股只存在本機。",
    HOLDINGS_CLOUD_NOT_ENABLED:"雲端持股表尚未建立，持股只存在本機。",
    HOLDINGS_CLOUD_FORBIDDEN:"雲端拒絕存取（帳號不在允許名單）。",
    HOLDINGS_CLOUD_FAILED:"雲端同步暫時失敗，持股已保留在本機。",
    HOLDINGS_REMOTE_OWNER_MISMATCH:"雲端資料身分不符，已停止同步。"
  });
  return Object.freeze({TABLE,create,plan,toRemote,fromRemote,messages});
});
