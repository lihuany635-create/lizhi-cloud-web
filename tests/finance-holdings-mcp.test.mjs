import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {createRequire} from "node:module";
import * as EdgeMath from "../supabase/functions/_shared/finance-holdings-math.mjs";
import {readOwnerHoldings,holdingsReport,quotesReport} from "../supabase/functions/_shared/finance-holdings-mcp.mjs";

const require=createRequire(import.meta.url);
const Domain=require("../finance/holdings/holdings-domain.js");
const Store=require("../finance/holdings/holdings-store.js");
const CloudSync=require("../finance/holdings/holdings-cloud-sync.js");

const QUOTES={"2330":{code:"2330",name:"台積電",price:2140,prevClose:2260,priceSource:"last",quotedAt:"2026-12-07T06:30:00.000Z",market:"tse"},"0050":{code:"0050",name:"元大台灣50",price:91.65,prevClose:96.4,priceSource:"mid",market:"tse"}};
const HOLDINGS=[{id:"a",code:"2330",shares:1000,avgCost:1850.5},{id:"b",code:"0050",shares:2500,avgCost:98},{id:"c",code:"6488",shares:150,avgCost:610},{id:"d",code:"00679B",shares:7,avgCost:28.15}];

// Minimal PostgREST-like fake: records the filters so owner scoping can be asserted.
function fakeAdmin(rows,{error=null}={}){
  const calls=[];
  const q={filters:[],select(f){calls.push(["select",f]);return q;},eq(k,v){calls.push(["eq",k,v]);q.filters.push(r=>r[k]===v);return q;},is(k,v){calls.push(["is",k,v]);q.filters.push(r=>(r[k]??null)===v);return q;},order(){return q;},
    limit(n){calls.push(["limit",n]);return Promise.resolve(error?{data:null,error}:{data:rows.filter(r=>q.filters.every(f=>f(r))).slice(0,n),error:null});}};
  return {calls,from(table){calls.push(["from",table]);q.filters=[];return q;}};
}

test("HMCP-01 Edge math mirrors the browser domain exactly",()=>{
  for(const fees of [undefined,Domain.normalizeFees({feeDiscount:0.6,minFee:1})]){
    const a=Domain.summarize(HOLDINGS,QUOTES,fees||Domain.DEFAULT_FEES),b=EdgeMath.summarize(HOLDINGS,QUOTES,fees||EdgeMath.DEFAULT_FEES);
    assert.deepEqual(JSON.parse(JSON.stringify(b)),JSON.parse(JSON.stringify({...a,rows:a.rows.map(({note,...r})=>r)})));
  }
});

test("HMCP-02 MCP reads only the verified owner's live rows",async()=>{
  const admin=fakeAdmin([
    {user_id:"owner",id:"a",code:"2330",name:"台積電",shares:1000,avg_cost:"1850.5000",updated_at:"2026-12-07T01:00:00Z",deleted_at:null},
    {user_id:"owner",id:"x",code:"2317",name:"鴻海",shares:10,avg_cost:"100",updated_at:"2026-12-07T01:00:00Z",deleted_at:"2026-12-07T02:00:00Z"},
    {user_id:"other",id:"z",code:"2454",name:"聯發科",shares:10,avg_cost:"100",updated_at:"2026-12-07T01:00:00Z",deleted_at:null}]);
  const rows=await readOwnerHoldings(admin,"owner");
  assert.deepEqual(rows.map(r=>r.code),["2330"]);assert.equal(rows[0].avgCost,1850.5);
  assert.ok(admin.calls.some(c=>c[0]==="eq"&&c[1]==="user_id"&&c[2]==="owner"));
  assert.ok(admin.calls.some(c=>c[0]==="is"&&c[1]==="deleted_at"&&c[2]===null));
  assert.ok(!admin.calls.some(c=>c[0]==="select"&&/note/.test(c[1])));
  await assert.rejects(()=>readOwnerHoldings(admin,""),/HOLDINGS_OWNER_REQUIRED/);
  await assert.rejects(()=>readOwnerHoldings(fakeAdmin([],{error:{message:"x"}}),"owner"),/HOLDINGS_CLOUD_READ_FAILED/);
});

test("HMCP-03 holdings report computes P/L and degrades when quotes fail",async()=>{
  const admin=fakeAdmin([{user_id:"owner",id:"a",code:"2330",name:"",shares:1000,avg_cost:"1850.5",updated_at:"2026-12-07T01:00:00Z",deleted_at:null}]);
  const report=await holdingsReport({admin,uid:"owner",fetchQuotesImpl:async()=>({quotes:QUOTES,fetchedAt:"t"})});
  assert.equal(report.holdings[0].unrealized,280031);assert.equal(report.totals.market_value,2140000);assert.match(report.notice,/不構成投資建議/);
  const degraded=await holdingsReport({admin,uid:"owner",fetchQuotesImpl:async()=>{throw new Error("down");}});
  assert.equal(degraded.quote_status,"unavailable");assert.equal(degraded.holdings[0].price,null);
  const empty=await holdingsReport({admin:fakeAdmin([]),uid:"owner"});
  assert.equal(empty.quote_status,"no_holdings");
});

test("HMCP-04 quote tool validates codes and caps at 10",async()=>{
  const r=await quotesReport(["2330"],{fetchQuotesImpl:async c=>({quotes:{"2330":QUOTES["2330"]},missing:[],fetchedAt:"t"})});
  assert.equal(r.quotes[0].price,2140);
  await assert.rejects(()=>quotesReport(["abc"]));
  await assert.rejects(()=>quotesReport(Array.from({length:11},(_,i)=>String(1100+i))),/TOO_MANY_CODES/);
});

test("HMCP-05 sync plan: newer side wins in both directions",()=>{
  const local=[{id:"1",updatedAt:"2026-12-07T02:00:00Z"},{id:"2",updatedAt:"2026-12-07T01:00:00Z"},{id:"3",updatedAt:"2026-12-07T01:00:00Z"}];
  const remote=[{id:"1",updatedAt:"2026-12-07T01:00:00Z"},{id:"2",updatedAt:"2026-12-07T03:00:00Z"},{id:"4",updatedAt:"2026-12-07T01:00:00Z"}];
  const {push,pull}=CloudSync.plan(local,remote);
  assert.deepEqual(push.map(r=>r.id).sort(),["1","3"]);assert.deepEqual(pull.map(r=>r.id).sort(),["2","4"]);
});

test("HMCP-06 sync pushes without notes, pulls remote, keeps local note, soft-deletes",async()=>{
  const store=Store.create({backend:Store.memoryBackend()});
  const mine=await store.save({code:"2330",shares:"1000",avgCost:"1850.5",note:"私人備註"});
  const remote=[{user_id:"owner",id:"r1",code:"0050",name:"元大台灣50",shares:2500,avg_cost:"98.0000",created_at:"2026-12-01T00:00:00Z",updated_at:"2026-12-01T00:00:00Z",deleted_at:null}];
  const upserts=[];
  const client={auth:{getUser:async()=>({data:{user:{id:"owner"}},error:null})},
    from:()=>({select:()=>({eq:()=>({limit:async()=>({data:remote,error:null})})}),upsert:async rows=>{upserts.push(...rows);return {error:null};}})};
  const sync=CloudSync.create({store,client});
  const result=await sync.sync();
  assert.equal(result.ok,true);assert.equal(result.pushed,1);assert.equal(result.pulled,1);
  assert.equal(upserts[0].id,mine.id);assert.equal(upserts[0].user_id,"owner");assert.ok(!JSON.stringify(upserts).includes("私人備註"));
  assert.deepEqual((await store.list()).map(h=>h.code).sort(),["0050","2330"]);
  await store.remove(mine.id);
  const raw=(await store.allRaw()).find(h=>h.id===mine.id);
  assert.ok(raw.deletedAt);assert.equal((await store.list()).length,1);
  await sync.sync();
  assert.ok(upserts.at(-1).deleted_at,"deletion is pushed as soft delete");
});

test("HMCP-07 sync failures are classified and never throw",async()=>{
  const store=Store.create({backend:Store.memoryBackend()});
  const mk=err=>CloudSync.create({store,client:{auth:{getUser:async()=>({data:{user:{id:"owner"}},error:null})},from:()=>({select:()=>({eq:()=>({limit:async()=>({data:null,error:err})})})})}});
  assert.equal((await mk({code:"PGRST205",message:"Could not find the table"}).sync()).code,"HOLDINGS_CLOUD_NOT_ENABLED");
  assert.equal((await mk({code:"42501",message:"permission denied"}).sync()).code,"HOLDINGS_CLOUD_FORBIDDEN");
  assert.equal((await CloudSync.create({store,client:{auth:{getUser:async()=>({data:{user:null},error:null})},from(){}}}).sync()).code,"HOLDINGS_AUTH_REQUIRED");
  // Default client comes from globalThis.LizhiAuth (browser), not an injected one.
  globalThis.LizhiAuth={client:{auth:{getUser:async()=>({data:{user:null},error:{message:"Auth session missing!"}})},from(){}}};
  try{assert.equal((await CloudSync.create({store}).sync()).code,"HOLDINGS_AUTH_REQUIRED");}finally{delete globalThis.LizhiAuth;}
  const foreign=CloudSync.create({store,client:{auth:{getUser:async()=>({data:{user:{id:"owner"}},error:null})},from:()=>({select:()=>({eq:()=>({limit:async()=>({data:[{user_id:"intruder",id:"x",code:"2330",shares:1,avg_cost:1,created_at:"2026-12-01T00:00:00Z",updated_at:"2026-12-01T00:00:00Z"}],error:null})})})})}});
  assert.equal((await foreign.sync()).code,"HOLDINGS_REMOTE_OWNER_MISMATCH");
});

test("HMCP-08 migration is owner-only with allowlist and no hard delete",()=>{
  const sql=fs.readFileSync(new URL("../supabase/migrations/20261207120000_lizhi_finance_holdings.sql",import.meta.url),"utf8");
  assert.match(sql,/enable row level security/);
  assert.match(sql,/as restrictive for all to authenticated[\s\S]*lizhi_web_is_allowed\(\)/);
  for(const op of ["select","insert","update"])assert.match(sql,new RegExp(`for ${op} to authenticated`));
  assert.doesNotMatch(sql,/for delete/);assert.doesNotMatch(sql,/\bnote\b/);
  assert.match(sql,/revoke all on table public\.lizhi_finance_holdings from anon/);
});
