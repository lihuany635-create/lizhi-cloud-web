/* Holdings persistence: its own IndexedDB so the ledger DB schema and sync stay untouched.
   Every record carries ownerId. Signed in, only that owner's rows are visible; signed out, only
   unowned (device-local) rows. Unowned rows from v1 are never auto-assigned: the signed-in owner
   must explicitly claim them. Cloud bookkeeping (version/dirty/conflict) mirrors the budget store. */
(function(root,factory){
  "use strict";
  const isNode=typeof module==="object"&&module.exports;
  const api=factory(isNode?require("./holdings-domain.js"):root.FinanceHoldingsDomain,root);
  if(isNode)module.exports=api;
  root.FinanceHoldingsStore=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(Domain,root){
  "use strict";
  const DB_NAME="lizhi-finance-holdings",DB_VERSION=1;
  const USER_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const newId=()=>globalThis.crypto?.randomUUID?globalThis.crypto.randomUUID():`h-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,10)}`;
  const fail=(code,message)=>Object.assign(new Error(message||code),{code});
  const scopeOf=row=>row?.ownerId??null;
  const stamp=()=>new Date().toISOString();

  function openDb(indexedDB=globalThis.indexedDB){
    return new Promise((resolve,reject)=>{
      if(!indexedDB)return reject(fail("HOLDINGS_DB_UNAVAILABLE","此瀏覽器不支援本機資料庫。"));
      const request=indexedDB.open(DB_NAME,DB_VERSION);
      request.onupgradeneeded=()=>{const db=request.result;
        if(!db.objectStoreNames.contains("holdings"))db.createObjectStore("holdings",{keyPath:"id"});
        if(!db.objectStoreNames.contains("meta"))db.createObjectStore("meta",{keyPath:"key"});};
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(Object.assign(fail("HOLDINGS_DB_OPEN_FAILED","無法開啟持股資料庫。"),{cause:request.error}));
    });
  }
  function tx(db,store,mode,fn){
    return new Promise((resolve,reject)=>{const t=db.transaction(store,mode),s=t.objectStore(store);let result;
      const req=fn(s);if(req)req.onsuccess=()=>{result=req.result;};
      t.oncomplete=()=>resolve(result);t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);});
  }

  // Memory backend for tests / browsers without IndexedDB.
  function memoryBackend(){
    const stores={holdings:new Map(),meta:new Map()};
    return {
      all:async store=>[...stores[store].values()].map(v=>structuredClone(v)),
      get:async(store,key)=>structuredClone(stores[store].get(key)),
      put:async(store,value,key)=>{stores[store].set(key,structuredClone(value));},
      del:async(store,key)=>{stores[store].delete(key);}
    };
  }
  function idbBackend(indexedDB){
    let dbPromise=null;const db=()=>dbPromise||(dbPromise=openDb(indexedDB).catch(e=>{dbPromise=null;throw e;}));
    return {
      all:async store=>tx(await db(),store,"readonly",s=>s.getAll()),
      get:async(store,key)=>tx(await db(),store,"readonly",s=>s.get(key)),
      put:async(store,value)=>tx(await db(),store,"readwrite",s=>s.put(value)),
      del:async(store,key)=>tx(await db(),store,"readwrite",s=>s.delete(key))
    };
  }

  // Current owner: the verified, allowlisted Supabase user, or null when signed out / not verified.
  // Never throws: an unverifiable session simply means "device-local scope".
  function defaultOwner(){
    return async()=>{
      try{
        const id=await root.FinanceBudgetOwner?.requireOwner?.();
        return typeof id==="string"&&USER_ID.test(id)?id:null;
      }catch{return null;}
    };
  }

  function create({backend,owner}={}){
    const io=backend||(globalThis.indexedDB?idbBackend(globalThis.indexedDB):memoryBackend());
    const currentOwner=owner||defaultOwner();
    async function scope(){const id=await currentOwner();return id&&USER_ID.test(id)?id:null;}
    const order=(a,b)=>a.code.localeCompare(b.code)||String(a.createdAt).localeCompare(String(b.createdAt));
    async function rowsFor(ownerId,{includeDeleted=false}={}){
      return (await io.all("holdings")).filter(h=>scopeOf(h)===ownerId&&(includeDeleted||!h.deletedAt)).sort(order);
    }
    async function mine(id,ownerId){
      const row=await io.get("holdings",id);
      return row&&scopeOf(row)===ownerId?row:null;
    }

    async function list(){return rowsFor(await scope());}
    async function save(input,{id}={}){
      const ownerId=await scope();
      const valid=Domain.validateHolding(input),now=stamp();
      const existing=id?await mine(id,ownerId):null;
      if(id&&!existing)throw fail("HOLDING_NOT_FOUND","找不到這筆持股。");
      const market=code=>code.startsWith("HK:")?"HK":code.startsWith("US:")?"US":"TW";
      if(existing&&market(existing.code)!==market(valid.code))
        throw Object.assign(fail("HOLDING_INVALID","不能修改既有持股的市場幣別，請另建持股。"),{field:"code"});
      const record={...(existing||{}),...valid,id:existing?.id||newId(),ownerId,
        version:existing?.version??0,dirty:true,createdAt:existing?.createdAt||now,updatedAt:now};
      await io.put("holdings",record,record.id);
      return record;
    }
    // Soft delete so cloud sync can tell other devices (and the MCP) the holding is gone.
    async function remove(id){
      const ownerId=await scope();
      const existing=await mine(id,ownerId);if(!existing)throw fail("HOLDING_NOT_FOUND","找不到這筆持股。");
      const now=stamp();
      await io.put("holdings",{...existing,deletedAt:now,updatedAt:now,dirty:true},id);
    }

    // ----- legacy (unowned) rows: visible to a signed-in owner only as a claim offer -----
    async function unclaimed(){
      const ownerId=await scope();
      if(!ownerId)return [];
      return rowsFor(null);
    }
    async function claim(ids){
      const ownerId=await scope();
      if(!ownerId)throw fail("HOLDINGS_AUTH_REQUIRED");
      const wanted=new Set(ids);let claimed=0;
      for(const row of await rowsFor(null)){
        if(!wanted.has(row.id))continue;
        // Fresh cloud identity: a legacy row has never been uploaded under this owner.
        await io.put("holdings",{...row,ownerId,version:0,dirty:true,conflict:null,updatedAt:stamp()},row.id);
        claimed++;
      }
      return claimed;
    }

    // ----- sync bookkeeping (owner passed explicitly by the sync engine, re-checked here) -----
    async function assertScope(ownerId){
      const current=await scope();
      if(!ownerId||current!==ownerId)throw fail("HOLDINGS_IDENTITY_CHANGED");
    }
    async function syncRows(ownerId){await assertScope(ownerId);return rowsFor(ownerId,{includeDeleted:true});}
    async function applyRemote(ownerId,remote){
      await assertScope(ownerId);
      const existing=await io.get("holdings",remote.id);
      if(existing&&scopeOf(existing)!==ownerId)throw fail("HOLDINGS_OWNER_CONFLICT");
      if(existing?.dirty)throw fail("HOLDINGS_DIRTY_CONFLICT");
      if(existing&&Number(existing.version)>Number(remote.version))return existing;
      const next={...remote,ownerId,dirty:false,conflict:null,note:existing?.note||""};
      await io.put("holdings",next,remote.id);
      return next;
    }
    async function markSynced(ownerId,id,expected,remote){
      await assertScope(ownerId);
      const current=await mine(id,ownerId);
      if(!current)throw fail("HOLDING_NOT_FOUND");
      // A second local edit may land while the upload was in flight; keep it dirty.
      const still=current.updatedAt===expected.updatedAt&&current.shares===remote.shares&&current.avgCost===remote.avgCost&&
        current.code===remote.code&&(current.taxCategory||"auto")===(remote.taxCategory||"auto")&&(current.deletedAt??null)===(remote.deletedAt??null);
      const next=still?{...remote,ownerId,dirty:false,conflict:null,note:current.note||""}:{...current,version:remote.version,conflict:null};
      await io.put("holdings",next,id);
      return next;
    }
    async function markConflict(ownerId,id,remote,reason){
      await assertScope(ownerId);
      const current=await mine(id,ownerId);if(!current)return null;
      const next={...current,conflict:{reason,remote:remote||null,at:stamp()}};
      await io.put("holdings",next,id);return next;
    }
    // A never-uploaded local row that was deleted before syncing: nothing to tell the cloud.
    async function dropLocalTombstone(ownerId,id){
      await assertScope(ownerId);
      const current=await mine(id,ownerId);
      if(current&&current.deletedAt&&Number(current.version)===0)await io.del("holdings",id);
    }
    async function conflicts(){return (await rowsFor(await scope(),{includeDeleted:true})).filter(r=>r.conflict);}
    // Owner decision on a conflict. "local": keep this device's values, rebased on the cloud version.
    // "cloud": take the cloud version and drop the local edit.
    async function resolveConflict(id,choice){
      const ownerId=await scope();
      const current=await mine(id,ownerId);
      if(!current?.conflict)throw fail("HOLDINGS_NO_CONFLICT");
      const remote=current.conflict.remote;
      if(choice==="cloud"){
        // The cloud has no such row: taking the cloud side removes this device's copy (owner's choice).
        if(!remote){await io.del("holdings",id);return null;}
        const next={...remote,ownerId,dirty:false,conflict:null,note:current.note||""};
        await io.put("holdings",next,id);return next;
      }
      if(choice!=="local")throw fail("HOLDINGS_INVALID_CHOICE");
      const next={...current,version:remote?Number(remote.version):0,dirty:true,conflict:null,updatedAt:stamp()};
      await io.put("holdings",next,id);return next;
    }

    // Meta is per scope (fees, auto-refresh); quote cache is public data and shared.
    const metaKey=async key=>key==="lastQuotes"?key:`${key}:${(await scope())||"local"}`;
    async function getMeta(key,fallback=null){const row=await io.get("meta",await metaKey(key));return row?row.value:fallback;}
    async function setMeta(key,value){const k=await metaKey(key);await io.put("meta",{key:k,value},k);return value;}

    return Object.freeze({scope,list,save,remove,unclaimed,claim,syncRows,applyRemote,markSynced,markConflict,
      dropLocalTombstone,conflicts,resolveConflict,getMeta,setMeta});
  }
  return Object.freeze({DB_NAME,DB_VERSION,USER_ID,create,memoryBackend});
});
