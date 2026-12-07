// In-memory stand-in for the Supabase holdings tables WITH the P1 guard-trigger semantics:
// inserts must start at version 1 (duplicate id → 23505), updates must be exactly version+1,
// server timestamps, owner-scoped like RLS. Used only by unit tests; never touches a network.
export function fakeCloud({owner="11111111-1111-4111-8111-111111111111",failOn=null}={}){
  const tables={lizhi_finance_holdings:new Map(),lizhi_finance_holdings_settings:new Map()};
  const log=[],hooks={before:null};let tick=0;
  const now=()=>new Date(Date.UTC(2026,11,7,1,0,tick++)).toISOString();
  const keyOf=(t,r)=>t==="lizhi_finance_holdings_settings"?r.user_id:`${r.user_id}/${r.id}`;
  const client={
    auth:{getUser:async()=>({data:{user:{id:owner}},error:null})},
    from(table){
      const state={table,op:"select",filters:[],body:null,range:null};
      const b={
        select(){return b;},
        insert(body){state.op="insert";state.body=body;return b;},
        update(body){state.op="update";state.body=body;return b;},
        eq(k,v){state.filters.push([k,v]);return b;},
        order(){return b;},
        range(from,to){state.range=[from,to];return b;},
        maybeSingle(){state.single=true;return b;},
        then(res,rej){return Promise.resolve().then(()=>run(state)).then(res,rej);}
      };
      return b;
    }
  };
  function run(s){
    log.push({table:s.table,op:s.op,filters:s.filters,body:s.body});
    if(hooks.before)hooks.before(s);
    if(failOn&&failOn(s))return {data:null,error:failOn(s)};
    const t=tables[s.table];
    const match=r=>r.user_id===owner&&s.filters.every(([k,v])=>r[k]===v);
    if(s.op==="select"){
      let rows=[...t.values()].filter(match).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
      if(s.range)rows=rows.slice(s.range[0],s.range[1]+1);
      return s.single?{data:rows[0]?structuredClone(rows[0]):null,error:null}:{data:structuredClone(rows),error:null};
    }
    if(s.op==="insert"){
      const row={...s.body};
      if(row.user_id!==owner)return {data:null,error:{code:"42501",message:"new row violates row-level security policy"}};
      if(row.version!==1)return {data:null,error:{code:"23514",message:"HOLDINGS_INVALID_INITIAL_VERSION"}};
      const k=keyOf(s.table,row);
      if(t.has(k))return {data:null,error:{code:"23505",message:"duplicate key"}};
      const ts=now();Object.assign(row,{created_at:ts,updated_at:ts});
      t.set(k,row);return {data:structuredClone(row),error:null};
    }
    if(s.op==="update"){
      const hits=[...t.values()].filter(match);
      for(const old of hits){
        if(s.body.version!==old.version+1)return {data:null,error:{code:"23514",message:"HOLDINGS_VERSION_CONFLICT"}};
        Object.assign(old,s.body,{updated_at:now()});
      }
      return {data:hits[0]?structuredClone(hits[0]):null,error:null};
    }
  }
  // Another device editing directly in the cloud (bumps the version like a real CAS write).
  function remoteEdit(id,patch){
    const row=tables.lizhi_finance_holdings.get(`${owner}/${id}`);
    Object.assign(row,patch,{version:row.version+1,updated_at:now()});
    return structuredClone(row);
  }
  function seed(row){const r={user_id:owner,version:1,tax_category:"auto",deleted_at:null,created_at:now(),updated_at:now(),...row};tables.lizhi_finance_holdings.set(`${r.user_id}/${r.id}`,r);return r;}
  return {client,tables,log,hooks,remoteEdit,seed,owner,rows:()=>[...tables.lizhi_finance_holdings.values()].map(r=>structuredClone(r))};
}
