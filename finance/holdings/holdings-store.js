/* Holdings persistence: its own IndexedDB so the ledger DB schema and sync stay untouched. Local-only. */
(function(root,factory){
  "use strict";
  const isNode=typeof module==="object"&&module.exports;
  const api=factory(isNode?require("./holdings-domain.js"):root.FinanceHoldingsDomain);
  if(isNode)module.exports=api;
  root.FinanceHoldingsStore=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(Domain){
  "use strict";
  const DB_NAME="lizhi-finance-holdings",DB_VERSION=1;
  const newId=()=>globalThis.crypto?.randomUUID?globalThis.crypto.randomUUID():`h-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,10)}`;

  function openDb(indexedDB=globalThis.indexedDB){
    return new Promise((resolve,reject)=>{
      if(!indexedDB)return reject(Object.assign(new Error("此瀏覽器不支援本機資料庫。"),{code:"HOLDINGS_DB_UNAVAILABLE"}));
      const request=indexedDB.open(DB_NAME,DB_VERSION);
      request.onupgradeneeded=()=>{const db=request.result;
        if(!db.objectStoreNames.contains("holdings"))db.createObjectStore("holdings",{keyPath:"id"});
        if(!db.objectStoreNames.contains("meta"))db.createObjectStore("meta",{keyPath:"key"});};
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(Object.assign(new Error("無法開啟持股資料庫。"),{code:"HOLDINGS_DB_OPEN_FAILED",cause:request.error}));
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

  function create({backend}={}){
    const io=backend||(globalThis.indexedDB?idbBackend(globalThis.indexedDB):memoryBackend());
    async function list(){return (await io.all("holdings")).filter(h=>!h.deletedAt).sort((a,b)=>a.code.localeCompare(b.code)||String(a.createdAt).localeCompare(String(b.createdAt)));}
    async function save(input,{id}={}){
      const valid=Domain.validateHolding(input),now=new Date().toISOString();
      const existing=id?await io.get("holdings",id):null;
      if(id&&!existing)throw Object.assign(new Error("找不到這筆持股。"),{code:"HOLDING_NOT_FOUND"});
      const record={...(existing||{}),...valid,id:existing?.id||newId(),createdAt:existing?.createdAt||now,updatedAt:now};
      await io.put("holdings",record,record.id);
      return record;
    }
    // Soft delete so cloud sync can tell other devices (and the MCP) the holding is gone.
    async function remove(id){
      const existing=await io.get("holdings",id);if(!existing)return;
      const now=new Date().toISOString();
      await io.put("holdings",{...existing,deletedAt:now,updatedAt:now},id);
    }
    async function allRaw(){return io.all("holdings");}
    // Apply a newer remote version; keeps the local-only note.
    async function applyRemote(remote){
      const existing=await io.get("holdings",remote.id);
      await io.put("holdings",{...remote,note:existing?.note||""},remote.id);
    }
    async function getMeta(key,fallback=null){const row=await io.get("meta",key);return row?row.value:fallback;}
    async function setMeta(key,value){await io.put("meta",{key,value},key);return value;}
    return Object.freeze({list,save,remove,allRaw,applyRemote,getMeta,setMeta});
  }
  return Object.freeze({DB_NAME,DB_VERSION,create,memoryBackend});
});
