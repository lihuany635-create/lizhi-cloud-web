(function(root,factory){
  "use strict";
  const api=factory(root,typeof module==="object"&&module.exports?require("./finance-sync-store.js"):root.FinanceSyncStore);
  if(typeof module==="object"&&module.exports)module.exports=api;
  root.FinanceSync=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(root,CloudStore){
  "use strict";
  const REFERENCE_KINDS=Object.freeze(["accounts","categories","creditCards"]),ORDER=Object.freeze([...REFERENCE_KINDS,"transactions"]);
  const keyOf=(kind,id)=>`${kind}:${id}`;
  const timeOf=value=>Date.parse(value||0)||0;
  const canonical=value=>JSON.stringify(value,Object.keys(value||{}).sort());
  function compare(local,remote){const localTime=timeOf(local?.updatedAt||local?.createdAt),remoteTime=timeOf(remote?.updated_at||remote?.created_at);if(localTime!==remoteTime)return localTime>remoteTime?1:-1;return canonical(local)>=canonical(remote?.payload)?1:-1;}
  // Deep, key-order-independent form that ignores null/undefined fields, so a record
  // round-tripped through jsonb (which reorders keys and adds deletedAt:null) still matches.
  const stable=value=>{if(Array.isArray(value))return value.map(stable);if(value&&typeof value==="object"){const out={};for(const key of Object.keys(value).sort()){if(value[key]===null||value[key]===undefined)continue;out[key]=stable(value[key]);}return out;}return value;};
  const sameRecord=(local,remotePayload)=>JSON.stringify(stable(local))===JSON.stringify(stable(remotePayload));
  const isPristineSystemCategory=(kind,record)=>kind==="categories"&&record?.system===true&&String(record.id||"").startsWith("system-")&&record.createdAt===record.updatedAt;
  function isCloud(scope=root){return Boolean(scope?.LizhiAuth?.user&&scope.location?.hostname?.endsWith("github.io"));}
  function create({storage=root.FinanceStorage,store=CloudStore,scope=root,delayMs=500}={}){
    if(!storage?.sync||!store?.list||!store?.upsert)throw new TypeError("FinanceSync 需要 FinanceStorage.sync 與 FinanceSyncStore。");
    let busy=false,timer=null,status=Object.freeze({state:"idle",lastSyncedAt:null,error:null,pending:0,deferred:0}),listeners=new Set();
    const emit=next=>{status=Object.freeze({...status,...next});for(const listener of listeners)listener(status);return status;};
    // Background (quiet) syncs only notify listeners when the visible state changes,
    // so periodic pulls do not re-render the page while the user is typing.
    const settle=(next,quiet)=>{const before=status;if(!quiet)return emit(next);status=Object.freeze({...status,...next});if(status.state!==before.state||status.deferred!==before.deferred||status.error?.code!==before.error?.code)for(const listener of listeners)listener(status);return status;};
    async function sync({force=false,quiet=false}={}){
      if(busy)return status;if(!force&&!isCloud(scope))return status;
      busy=true;if(!quiet)emit({state:"syncing",error:null});
      try{
        const remoteRows=await store.list();if(remoteRows.ownerId&&storage.sync.bindOwner)await storage.sync.bindOwner(remoteRows.ownerId);
        const remote=new Map(remoteRows.map(row=>[keyOf(row.kind,row.id),row])),localRows=new Map(),uploads=[];let applied=0,deferred=0;
        for(const kind of ORDER)for(const row of await storage.sync.list(kind))localRows.set(keyOf(kind,row.id),{kind,record:row});
        for(const kind of ORDER){
          const ids=new Set();for(const item of localRows.values())if(item.kind===kind)ids.add(item.record.id);for(const row of remoteRows)if(row.kind===kind)ids.add(row.id);
          for(const id of ids){
            const key=keyOf(kind,id),local=localRows.get(key)?.record,cloud=remote.get(key);
            if(local&&!cloud){uploads.push({kind,record:local});continue;}
            if(!local&&cloud){if(kind==="transactions"&&!await storage.sync.referencesPresent(cloud.payload)){deferred+=1;continue;}await storage.sync.put(kind,cloud.payload);applied+=1;continue;}
            if(!local||!cloud)continue;
            if(kind==="accounts"&&cloud.payload.version){
              if((local.version??0)!==cloud.payload.version||!local.accountDirty){
                if(local.accountDirty||(local.version==null&&!sameRecord(local,cloud.payload))){
                  if(!storage.settings?.set)throw Object.assign(new Error("ACCOUNTS_CONFLICT_STORE_REQUIRED"),{code:"ACCOUNTS_CONFLICT_STORE_REQUIRED"});
                  await storage.settings.set("account-conflict:"+(local.accountOwner||"unclaimed")+":"+id,{local,remote:cloud.payload,at:Date.now()});deferred+=1;
                }
                await storage.sync.put(kind,cloud.payload);applied+=1;continue;
              }
              uploads.push({kind,record:local});continue;
            }
            if(sameRecord(local,cloud.payload))continue;
            if(!isPristineSystemCategory(kind,local)&&compare(local,cloud)>=0)uploads.push({kind,record:local});
            else{if(kind==="transactions"&&!await storage.sync.referencesPresent(cloud.payload)){deferred+=1;continue;}await storage.sync.put(kind,cloud.payload);applied+=1;}
          }
        }
        if(uploads.length){const saved=await store.upsert(uploads);for(const row of saved||[])if(row.kind==="accounts"&&row.payload){
          const sent=uploads.find(e=>e.kind==="accounts"&&e.record.id===row.id)?.record;
          const latest=await storage.sync.get?.("accounts",row.id);
          if(latest?.accountDirty&&latest.accountRequestId!==sent?.accountRequestId){
            if(!storage.settings?.set)throw Object.assign(new Error("ACCOUNTS_CONFLICT_STORE_REQUIRED"),{code:"ACCOUNTS_CONFLICT_STORE_REQUIRED"});
            await storage.settings.set("account-conflict:"+(latest.accountOwner||"unclaimed")+":"+row.id,{local:latest,remote:row.payload,at:Date.now()});deferred+=1;
          }
          await storage.sync.put(row.kind,row.payload,{expectedRequestId:sent?.accountRequestId});applied+=1;
        }}
        settle({state:deferred?"pending":"synced",lastSyncedAt:Date.now(),error:null,pending:0,deferred},quiet);return Object.freeze({ok:true,uploaded:uploads.length,applied,deferred,status});
      }catch(error){settle({state:"error",error:{code:String(error?.code||"SYNC_FAILED"),message:"本機帳本已保留，雲端同步暫時失敗。"}},quiet);return Object.freeze({ok:false,error:status.error,status});}
      finally{busy=false;}
    }
    function schedule(){if(!isCloud(scope))return status;emit({state:"pending",pending:status.pending+1});clearTimeout(timer);timer=setTimeout(()=>void sync(),delayMs);return status;}
    function cancel(){if(timer)clearTimeout(timer);timer=null;}
    function subscribe(listener){if(typeof listener!=="function")throw new TypeError("listener 必須是函式");listeners.add(listener);listener(status);return()=>listeners.delete(listener);}
    return Object.freeze({sync,schedule,cancel,subscribe,getStatus:()=>status});
  }
  return Object.freeze({REFERENCE_KINDS,ORDER,keyOf,compare,sameRecord,isPristineSystemCategory,isCloud,create});
});
