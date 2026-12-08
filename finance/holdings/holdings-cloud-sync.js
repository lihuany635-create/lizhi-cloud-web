/* Holdings cloud sync with server-side versions (compare-and-set), modelled on budget-sync.
   - The server version decides, never device clocks: an upload must name the version it edits.
   - A clean local row takes newer cloud versions; a dirty local row facing a newer cloud version
     becomes a conflict that keeps BOTH sides until the owner chooses (store.resolveConflict).
   - Identity is re-checked before and after every network step; a sign-out/switch aborts.
   - Private notes never leave the device. Fee settings sync through their own CAS row. */
(function(root,factory){
  "use strict";
  const isNode=typeof module==="object"&&module.exports;
  const api=factory(isNode?require("./holdings-domain.js"):root.FinanceHoldingsDomain,root);
  if(isNode)module.exports=api;
  root.FinanceHoldingsCloudSync=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(Domain,root){
  "use strict";
  const TABLE="lizhi_finance_holdings",SETTINGS="lizhi_finance_holdings_settings";
  const FIELDS="id,user_id,code,name,shares,avg_cost,tax_category,fee_schedule,version,created_at,updated_at,deleted_at";
  const SETTINGS_FIELDS="user_id,fee_discount,min_fee,version,updated_at";
  const PAGE=250,MAX_ROWS=2000;
  const error=(code,cause)=>Object.assign(new Error(code),{code,cause});
  const iso=v=>new Date(v).toISOString();

  function toRemote(record,userId){
    const valid=Domain.validateHolding(record);
    return {id:String(record.id),user_id:userId,code:valid.code,name:valid.name,shares:valid.shares,avg_cost:valid.avgCost,
      tax_category:valid.taxCategory,...(valid.feeSchedule!==undefined?{fee_schedule:valid.feeSchedule}:{}),deleted_at:record.deletedAt||null};
  }
  function fromRemote(row,userId){
    if(!row||row.user_id!==userId)throw error("HOLDINGS_REMOTE_OWNER_MISMATCH");
    const version=Number(row.version);
    if(!Number.isSafeInteger(version)||version<1)throw error("HOLDINGS_REMOTE_INVALID_VERSION");
    const valid=Domain.validateHolding({code:row.code,shares:String(row.shares),avgCost:String(Number(row.avg_cost)),name:row.name,taxCategory:row.tax_category||"auto",feeSchedule:row.fee_schedule??null});
    return {id:String(row.id),ownerId:userId,code:valid.code,name:valid.name,shares:valid.shares,avgCost:valid.avgCost,taxCategory:valid.taxCategory,feeSchedule:valid.feeSchedule??null,
      version,createdAt:iso(row.created_at),updatedAt:iso(row.updated_at),deletedAt:row.deleted_at?iso(row.deleted_at):null};
  }
  function classify(err){
    const code=String(err?.code||""),msg=String(err?.message||"");
    if(code==="42P01"||code==="PGRST205"||code==="42703"||/does not exist|schema cache/i.test(msg))return "HOLDINGS_CLOUD_NOT_ENABLED";
    if(code==="42501"||/permission|row-level security/i.test(msg))return "HOLDINGS_CLOUD_FORBIDDEN";
    if(/VERSION_CONFLICT/.test(msg))return "HOLDINGS_VERSION_CONFLICT";
    return "HOLDINGS_CLOUD_FAILED";
  }
  const fatal=code=>/AUTH|IDENTITY|OWNER_MISMATCH|NOT_ENABLED|FORBIDDEN/.test(code);

  function defaultOwner(){
    return async()=>{
      const id=await root.FinanceBudgetOwner?.requireOwner?.();
      if(!id)throw error("HOLDINGS_AUTH_REQUIRED");
      return id;
    };
  }

  function create({store,client,owner,settings}={}){
    const requireOwner=owner||defaultOwner();
    const db=()=>{const c=client||globalThis.LizhiAuth?.client;if(!c?.from)throw error("HOLDINGS_AUTH_REQUIRED");return c;};
    let running=null;

    async function listRemote(c,ownerId){
      const rows=[];
      for(let offset=0;offset<MAX_ROWS;offset+=PAGE){
        const {data,error:err}=await c.from(TABLE).select(FIELDS).eq("user_id",ownerId).order("id",{ascending:true}).range(offset,offset+PAGE-1);
        if(err)throw error(classify(err),err);
        if(!Array.isArray(data))throw error("HOLDINGS_REMOTE_MALFORMED");
        rows.push(...data);
        if(data.length<PAGE)return rows;
      }
      throw error("HOLDINGS_CLOUD_ROW_LIMIT");
    }
    async function insert(c,ownerId,row){
      const {data,error:err}=await c.from(TABLE).insert({...toRemote(row,ownerId),version:1}).select(FIELDS).maybeSingle();
      if(err?.code==="23505"){
        // Uncertain earlier insert: accept only if the stored row is exactly what we meant to write.
        const {data:same,error:readErr}=await c.from(TABLE).select(FIELDS).eq("user_id",ownerId).eq("id",row.id).maybeSingle();
        if(readErr||!same)throw error("HOLDINGS_CLOUD_FAILED",readErr);
        const want=toRemote(row,ownerId),got=fromRemote(same,ownerId);
        if(Number(same.version)===1&&got.code===want.code&&got.shares===want.shares&&got.avgCost===Number(want.avg_cost)&&got.taxCategory===want.tax_category&&["broker","rate","perShare","minimum","flat","regulatoryRate"].every(k=>(got.feeSchedule?.[k]??null)===(want.fee_schedule?.[k]??null)))return same;
        throw error("HOLDINGS_VERSION_CONFLICT");
      }
      if(err)throw error(classify(err),err);
      if(!data)throw error("HOLDINGS_WRITE_NOT_CONFIRMED");
      return data;
    }
    async function update(c,ownerId,row){
      const base=Number(row.version);
      const body=toRemote(row,ownerId);delete body.id;delete body.user_id;
      const {data,error:err}=await c.from(TABLE).update({...body,version:base+1})
        .eq("user_id",ownerId).eq("id",row.id).eq("version",base).select(FIELDS).maybeSingle();
      if(err)throw error(classify(err),err);
      if(!data)throw error("HOLDINGS_VERSION_CONFLICT");
      return data;
    }

    async function syncOnce(){
      const result={ok:false,state:"syncing",pushed:0,pulled:0,conflicts:[],errors:[],settings:null,at:null};
      let ownerId;
      try{ownerId=await requireOwner();}catch{return {...result,state:"local",code:"HOLDINGS_AUTH_REQUIRED"};}
      const same=async()=>{let now;try{now=await requireOwner();}catch{now=null;}if(now!==ownerId)throw error("HOLDINGS_IDENTITY_CHANGED");};
      try{
        const c=db();
        const raw=await listRemote(c,ownerId);
        await same();
        // Fail closed before touching local data if any row belongs to someone else.
        for(const row of raw)if(row?.user_id!==ownerId)throw error("HOLDINGS_REMOTE_OWNER_MISMATCH");
        const remote=new Map();
        for(const row of raw){try{remote.set(String(row.id),fromRemote(row,ownerId));}catch(e){result.errors.push({id:row.id,code:e.code||"HOLDINGS_REMOTE_INVALID"});}}
        const local=await store.syncRows(ownerId);
        const localById=new Map(local.map(r=>[r.id,r]));

        for(const r of remote.values()){
          const mine=localById.get(r.id);
          if(mine?.dirty){
            if(r.version>Number(mine.version)){await store.markConflict(ownerId,r.id,r,"HOLDINGS_VERSION_CONFLICT");result.conflicts.push({id:r.id,code:"HOLDINGS_VERSION_CONFLICT"});}
            continue;
          }
          if(!mine||r.version>Number(mine.version)){await store.applyRemote(ownerId,r);result.pulled++;}
        }
        for(const row of local){
          if(!row.dirty||row.conflict)continue;
          const onCloud=remote.get(row.id);
          if(onCloud&&onCloud.version!==Number(row.version))continue; // recorded above
          if(!onCloud&&Number(row.version)!==0){
            await store.markConflict(ownerId,row.id,null,"HOLDINGS_REMOTE_MISSING");
            result.conflicts.push({id:row.id,code:"HOLDINGS_REMOTE_MISSING"});continue;
          }
          if(!onCloud&&row.deletedAt){await store.dropLocalTombstone(ownerId,row.id);continue;}
          try{
            const saved=onCloud?await update(c,ownerId,row):await insert(c,ownerId,row);
            await same();
            await store.markSynced(ownerId,row.id,row,fromRemote(saved,ownerId));
            result.pushed++;
          }catch(e){
            const code=e.code||"HOLDINGS_CLOUD_FAILED";
            if(fatal(code))throw e;
            if(code==="HOLDINGS_VERSION_CONFLICT"){
              const {data}=await c.from(TABLE).select(FIELDS).eq("user_id",ownerId).eq("id",row.id).maybeSingle();
              await store.markConflict(ownerId,row.id,data?fromRemote(data,ownerId):null,code);
              result.conflicts.push({id:row.id,code});
            }else result.errors.push({id:row.id,code});
          }
        }
        if(settings)result.settings=await settings.sync({client:c,ownerId,same});
        await same();
        result.at=new Date().toISOString();
        result.ok=!result.conflicts.length&&!result.errors.length&&result.settings?.state!=="conflict";
        result.state=result.conflicts.length||result.settings?.state==="conflict"?"conflict":result.errors.length?"error":"ok";
        return result;
      }catch(e){
        const code=e.code||classify(e);
        return {...result,state:/NOT_ENABLED/.test(code)||/AUTH/.test(code)?"local":"error",code};
      }
    }
    function sync(){
      if(!running)running=syncOnce().finally(()=>{running=null;});
      return running;
    }
    async function readUsValuations(){
      const ownerId=await requireOwner(),c=db();
      const fields="user_id,holding_id,holding_version,code,price_usd,usd_twd,stock_as_of,fx_as_of,provider,stock_url,fx_url,saved_at";
      const {data,error:err}=await c.from("lizhi_finance_us_valuations").select(fields).eq("user_id",ownerId).limit(200);
      if(err)throw error(classify(err),err);
      if(await requireOwner()!==ownerId||!Array.isArray(data)||data.some(r=>r?.user_id!==ownerId))throw error("HOLDINGS_IDENTITY_CHANGED");
      return Object.fromEntries(data.map(r=>[r.holding_id,{version:Number(r.holding_version),code:r.code,currency:"USD",
        price:Number(r.price_usd),quotedAt:r.stock_as_of,source:r.provider,savedAt:r.saved_at,stockUrl:r.stock_url,
        fx:{pair:"USD/TWD",rate:Number(r.usd_twd),at:r.fx_as_of,source:"bank-of-taiwan",url:r.fx_url}}]));
    }
    return Object.freeze({sync,readUsValuations});
  }

  /* Fee settings shared by the web page and the MCP (one CAS row per owner).
     local: {feeDiscount,minFee,version,dirty}. A dirty local edit against a newer cloud row is a
     conflict that keeps the local values and surfaces both. */
  function createSettingsSync({store}){
    const KEY="feeSettings";
    async function sync({client,ownerId,same}){
      const local=await store.getMeta(KEY,null);
      const {data:row,error:err}=await client.from(SETTINGS).select(SETTINGS_FIELDS).eq("user_id",ownerId).maybeSingle();
      if(err)throw error(classify(err),err);
      await same();
      if(row&&row.user_id!==ownerId)throw error("HOLDINGS_REMOTE_OWNER_MISMATCH");
      const remote=row?{feeDiscount:Number(row.fee_discount),minFee:Number(row.min_fee),version:Number(row.version)}:null;
      if(!local?.dirty){
        if(remote&&(!local||remote.version>Number(local.version||0)))await store.setMeta(KEY,{...remote,dirty:false});
        return {state:"ok",pulled:!!remote};
      }
      const base=Number(local.version||0);
      if(remote&&remote.version!==base){await store.setMeta(KEY,{...local,conflict:remote});return {state:"conflict",remote};}
      const body={fee_discount:local.feeDiscount,min_fee:local.minFee};
      const q=remote
        ?client.from(SETTINGS).update({...body,version:base+1}).eq("user_id",ownerId).eq("version",base)
        :client.from(SETTINGS).insert({...body,user_id:ownerId,version:1});
      const {data,error:writeErr}=await q.select(SETTINGS_FIELDS).maybeSingle();
      if(writeErr?.code==="23505"||(!writeErr&&!data))return {state:"conflict"};
      if(writeErr)throw error(classify(writeErr),writeErr);
      await same();
      const current=await store.getMeta(KEY,null);
      const unchanged=current&&current.feeDiscount===local.feeDiscount&&current.minFee===local.minFee;
      await store.setMeta(KEY,unchanged?{feeDiscount:Number(data.fee_discount),minFee:Number(data.min_fee),version:Number(data.version),dirty:false}:{...current,version:Number(data.version)});
      return {state:"ok",pushed:true};
    }
    return Object.freeze({sync,KEY});
  }

  const messages=Object.freeze({
    HOLDINGS_AUTH_REQUIRED:"未登入，持股只存在本機。",
    HOLDINGS_CLOUD_NOT_ENABLED:"雲端持股表尚未升級，持股只存在本機。",
    HOLDINGS_CLOUD_FORBIDDEN:"雲端拒絕存取（帳號不在允許名單）。",
    HOLDINGS_CLOUD_FAILED:"雲端同步暫時失敗，持股已保留在本機。",
    HOLDINGS_IDENTITY_CHANGED:"登入身分在同步中改變，已停止同步。",
    HOLDINGS_REMOTE_OWNER_MISMATCH:"雲端資料身分不符，已停止同步。",
    HOLDINGS_CLOUD_ROW_LIMIT:"雲端持股筆數超過上限，已停止同步。"
  });
  return Object.freeze({TABLE,SETTINGS,FIELDS,create,createSettingsSync,toRemote,fromRemote,classify,messages});
});
