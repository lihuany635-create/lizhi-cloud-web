// P1/P2 holdings checks: owner partition, explicit legacy claim, server-version CAS sync,
// conflicts keep both sides, stale devices cannot revive deletions, shared fee settings,
// batched quotes that never count a missing price as 0. No network, no production.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {createRequire} from "node:module";
import {fakeCloud} from "./helpers/fake-holdings-cloud.mjs";
import {fetchQuotes as edgeFetchQuotes} from "../supabase/functions/lizhi-finance-quotes/quote-core.mjs";

const require=createRequire(import.meta.url);
const Domain=require("../finance/holdings/holdings-domain.js");
const Store=require("../finance/holdings/holdings-store.js");
const CloudSync=require("../finance/holdings/holdings-cloud-sync.js");

const A="11111111-1111-4111-8111-111111111111",B="22222222-2222-4222-8222-222222222222";

function device(cloud,{backend=Store.memoryBackend(),who={id:A}}={}){
  const store=Store.create({backend,owner:async()=>who.id});
  const settings=CloudSync.createSettingsSync({store});
  const sync=CloudSync.create({store,client:cloud.client,settings,owner:async()=>{if(!who.id)throw new Error("signed out");return who.id;}});
  return {store,sync,who,backend};
}
const H=(code,shares,avgCost,extra={})=>({code,shares:String(shares),avgCost:String(avgCost),...extra});

test("P1-01 local data is partitioned by owner; sign-out and account switch see nothing of A",async()=>{
  const backend=Store.memoryBackend(),who={id:null};
  const store=Store.create({backend,owner:async()=>who.id});
  const legacy=await store.save(H("2330",1000,600));
  assert.equal(legacy.ownerId,null);
  who.id=A;
  assert.deepEqual(await store.list(),[],"legacy rows are never shown as A's holdings automatically");
  assert.deepEqual((await store.unclaimed()).map(r=>r.id),[legacy.id]);
  const mine=await store.save(H("0050",2000,95));
  await store.setMeta("feeSettings",{feeDiscount:0.28,minFee:1,version:0,dirty:true});
  who.id=B;
  assert.deepEqual(await store.list(),[]);
  assert.equal(await store.getMeta("feeSettings",null),null,"fee settings are per owner too");
  await assert.rejects(()=>store.save(H("2330",1,1),{id:mine.id}),/找不到/);
  await assert.rejects(()=>store.remove(mine.id),/找不到/);
  who.id=null;
  assert.deepEqual((await store.list()).map(r=>r.id),[legacy.id],"signed out: only device-local rows");
  assert.deepEqual(await store.unclaimed(),[]);
  who.id=A;
  assert.deepEqual((await store.list()).map(r=>r.code),["0050"]);
  assert.equal((await store.getMeta("feeSettings")).feeDiscount,0.28);
});

test("P1-02 legacy rows are claimed only on explicit request and keep their data",async()=>{
  const who={id:null};
  const store=Store.create({backend:Store.memoryBackend(),owner:async()=>who.id});
  const a=await store.save(H("2330",1000,600,{note:"老資料"})),b=await store.save(H("2317",50,100));
  await assert.rejects(()=>store.claim([a.id]),/HOLDINGS_AUTH_REQUIRED/);
  who.id=A;
  assert.equal(await store.claim([a.id,"no-such-id"]),1);
  const list=await store.list();
  assert.equal(list.length,1);
  assert.deepEqual({owner:list[0].ownerId,version:list[0].version,dirty:list[0].dirty,shares:list[0].shares,note:list[0].note},
    {owner:A,version:0,dirty:true,shares:1000,note:"老資料"});
  assert.deepEqual((await store.unclaimed()).map(r=>r.id),[b.id],"the other legacy row stays untouched");
});

test("P1-03 sync inserts at version 1, never uploads notes, edits use version+1",async()=>{
  const cloud=fakeCloud({owner:A}),d=device(cloud);
  const h=await d.store.save(H("2330",1000,1850.5,{note:"私人備註",taxCategory:"stock"}));
  let r=await d.sync.sync();
  assert.equal(r.state,"ok");assert.equal(r.pushed,1);
  const [row]=cloud.rows();
  assert.equal(row.version,1);assert.equal(row.tax_category,"stock");assert.equal(row.user_id,A);
  assert.ok(!JSON.stringify(cloud.log).includes("私人備註"));
  const local=(await d.store.list())[0];
  assert.equal(local.version,1);assert.equal(local.dirty,false);assert.equal(local.note,"私人備註");
  r=await d.sync.sync();assert.equal(r.pushed,0,"nothing to push when clean");
  await d.store.save(H("2330",1200,1850.5,{taxCategory:"stock"}),{id:h.id});
  r=await d.sync.sync();
  assert.equal(r.pushed,1);assert.equal(cloud.rows()[0].version,2);assert.equal(cloud.rows()[0].shares,1200);
  const upd=cloud.log.find(l=>l.op==="update");
  assert.ok(upd.filters.some(([k,v])=>k==="version"&&v===1),"update is a compare-and-set on the base version");
});

test("P1-04 a concurrent edit becomes a conflict that keeps both sides until the owner chooses",async()=>{
  const cloud=fakeCloud({owner:A}),d=device(cloud);
  const h=await d.store.save(H("2330",1000,600));
  await d.sync.sync();
  cloud.remoteEdit(h.id,{shares:3000});                       // another device: version 2
  await d.store.save(H("2330",1500,600),{id:h.id});            // this device, still based on version 1
  let r=await d.sync.sync();
  assert.equal(r.state,"conflict");assert.equal(r.ok,false);
  const [c]=await d.store.conflicts();
  assert.equal(c.shares,1500,"local edit kept");assert.equal(c.conflict.remote.shares,3000,"cloud version kept");
  assert.equal(cloud.rows()[0].shares,3000,"cloud not overwritten");
  // Owner keeps the local values: rebased on version 2, uploaded as version 3.
  await d.store.resolveConflict(h.id,"local");
  r=await d.sync.sync();
  assert.equal(r.state,"ok");assert.equal(cloud.rows()[0].version,3);assert.equal(cloud.rows()[0].shares,1500);

  // Second conflict, owner keeps the cloud side.
  cloud.remoteEdit(h.id,{shares:4000});
  await d.store.save(H("2330",1,600),{id:h.id});
  await d.sync.sync();
  await d.store.resolveConflict(h.id,"cloud");
  const local=(await d.store.list())[0];
  assert.equal(local.shares,4000);assert.equal(local.dirty,false);assert.equal(local.version,4);
  assert.equal((await d.sync.sync()).pushed,0);
});

test("P1-05 a race between read and write is caught by the server version (no silent overwrite)",async()=>{
  const cloud=fakeCloud({owner:A}),d=device(cloud);
  const h=await d.store.save(H("2330",1000,600));
  await d.sync.sync();
  await d.store.save(H("2330",1100,600),{id:h.id});
  cloud.hooks.before=s=>{if(s.op==="update"){cloud.hooks.before=null;cloud.remoteEdit(h.id,{shares:7777});}};
  const r=await d.sync.sync();
  assert.equal(r.state,"conflict");
  assert.equal(cloud.rows()[0].shares,7777);
  const [c]=await d.store.conflicts();
  assert.equal(c.shares,1100);assert.equal(c.conflict.remote.shares,7777);
});

test("P1-06 a stale device cannot revive a holding deleted on another device",async()=>{
  const cloud=fakeCloud({owner:A});
  const d1=device(cloud),d2=device(cloud);
  const h=await d1.store.save(H("2330",1000,600));
  await d1.sync.sync();await d2.sync.sync();
  assert.equal((await d2.store.list()).length,1);
  await d1.store.remove(h.id);await d1.sync.sync();
  assert.ok(cloud.rows()[0].deleted_at);assert.equal(cloud.rows()[0].version,2);
  // Clean stale device: takes the deletion.
  await d2.sync.sync();
  assert.deepEqual(await d2.store.list(),[]);
  // Dirty stale device (edited before hearing about the deletion): conflict, cloud stays deleted.
  const d3=device(cloud);
  cloud.seed({id:"s1",code:"0050",name:"",shares:10,avg_cost:90});
  await d3.sync.sync();
  await d1.sync.sync();await d1.store.remove("s1");await d1.sync.sync();
  await d3.store.save(H("0050",20,90),{id:"s1"});
  const r=await d3.sync.sync();
  assert.equal(r.state,"conflict");
  const s1=cloud.rows().find(x=>x.id==="s1");
  assert.ok(s1.deleted_at,"deleted row not revived");assert.equal(s1.version,2);
});

test("P1-07 identity change during sync stops before any write",async()=>{
  const cloud=fakeCloud({owner:A});
  const store=Store.create({backend:Store.memoryBackend(),owner:async()=>A});
  await store.save(H("2330",1000,600));
  let calls=0;
  const sync=CloudSync.create({store,client:cloud.client,owner:async()=>calls++?B:A});
  const r=await sync.sync();
  assert.equal(r.code,"HOLDINGS_IDENTITY_CHANGED");assert.equal(r.ok,false);
  assert.equal(cloud.rows().length,0);
  assert.equal((await store.list())[0].dirty,true,"local edit kept for the next sync");
  const out=await CloudSync.create({store,client:cloud.client,owner:async()=>{throw new Error("x");}}).sync();
  assert.equal(out.state,"local");assert.equal(out.code,"HOLDINGS_AUTH_REQUIRED");
});

test("P1-08 never-uploaded deletions stay local; a row missing in the cloud is a conflict, not a re-insert",async()=>{
  const cloud=fakeCloud({owner:A}),d=device(cloud);
  const temp=await d.store.save(H("2330",1,1));
  await d.store.remove(temp.id);
  await d.sync.sync();
  assert.equal(cloud.rows().length,0);
  assert.deepEqual(await d.store.syncRows(A),[],"local tombstone dropped");
  // A row this device believes is on the cloud (version 3) but the cloud does not have.
  const ghost=await d.store.save(H("0050",5,90));
  await d.backend.put("holdings",{...(await d.backend.get("holdings",ghost.id)),version:3},ghost.id);
  const r=await d.sync.sync();
  assert.equal(r.state,"conflict");assert.equal(r.conflicts[0].code,"HOLDINGS_REMOTE_MISSING");
  assert.equal(cloud.rows().length,0);
  await d.store.resolveConflict(ghost.id,"local");
  await d.sync.sync();
  assert.equal(cloud.rows().length,1,"re-uploaded only after the owner chose");
});

test("P1-09 fee settings sync through their own CAS row and conflict instead of overwriting",async()=>{
  const cloud=fakeCloud({owner:A}),d=device(cloud);
  await d.store.setMeta("feeSettings",{feeDiscount:0.6,minFee:20,version:0,dirty:true});
  let r=await d.sync.sync();
  assert.equal(r.settings.state,"ok");
  const row=cloud.tables.lizhi_finance_holdings_settings.get(A);
  assert.deepEqual({d:row.fee_discount,m:row.min_fee,v:row.version},{d:0.6,m:20,v:1});
  assert.deepEqual(await d.store.getMeta("feeSettings"),{feeDiscount:0.6,minFee:20,version:1,dirty:false});
  // Second device pulls them.
  const d2=device(cloud);await d2.sync.sync();
  assert.equal((await d2.store.getMeta("feeSettings")).feeDiscount,0.6);
  // Concurrent change: cloud moves to v2 while this device edits from v1.
  Object.assign(row,{fee_discount:0.28,version:2});
  await d.store.setMeta("feeSettings",{feeDiscount:0.5,minFee:20,version:1,dirty:true});
  r=await d.sync.sync();
  assert.equal(r.state,"conflict");
  const meta=await d.store.getMeta("feeSettings");
  assert.equal(meta.feeDiscount,0.5);assert.equal(meta.conflict.feeDiscount,0.28);
  assert.equal(row.fee_discount,0.28,"cloud value not overwritten");
});

test("P1-10 cloud table not upgraded yet → local-only, data untouched",async()=>{
  const cloud=fakeCloud({owner:A,failOn:s=>s.op==="select"?{code:"42703",message:"column lizhi_finance_holdings.version does not exist"}:null});
  const d=device(cloud);
  await d.store.save(H("2330",1000,600));
  const r=await d.sync.sync();
  assert.equal(r.state,"local");assert.equal(r.code,"HOLDINGS_CLOUD_NOT_ENABLED");
  assert.equal((await d.store.list()).length,1);
});

test("P2-01 tax categories: auto guesses from the code, owner can override, exempt pays no tax",()=>{
  assert.equal(Domain.taxRule("0050","auto").resolved,"etf");
  assert.equal(Domain.taxRule("0050","auto").basis,"estimated_from_code");
  assert.equal(Domain.taxRule("2330","etf").rate,0.001);
  assert.equal(Domain.taxRule("00679B","exempt").rate,0);
  assert.equal(Domain.taxRule("2330","exempt").basis,"owner_set");
  assert.throws(()=>Domain.validateHolding(H("2330",1,1,{taxCategory:"bogus"})),e=>e.field==="taxCategory");
  assert.equal(Domain.validateHolding(H("2330",1,1)).taxCategory,"auto");
  const stock=Domain.computeHolding({code:"0050",shares:1000,avgCost:90,taxCategory:"stock"},{price:100,prevClose:99});
  const etf=Domain.computeHolding({code:"0050",shares:1000,avgCost:90},{price:100,prevClose:99});
  assert.equal(stock.sellTax,300);assert.equal(etf.sellTax,100);
});

test("P2-02 unknown previous close gives null day change, and missing quotes are excluded, not 0",()=>{
  const s=Domain.summarize([{id:"a",code:"2330",shares:1000,avgCost:600},{id:"b",code:"2317",shares:1000,avgCost:100},{id:"c",code:"6488",shares:100,avgCost:500}],
    {"2330":{price:700,prevClose:690},"2317":{price:110}});
  const b=s.rows.find(r=>r.code==="2317");
  assert.equal(b.dayChange,null);assert.equal(b.dayChangePct,null);
  assert.equal(s.dayChange,10000);assert.equal(s.dayChangeCount,1);assert.equal(s.dayChangePartial,true);
  assert.equal(s.partial,true);assert.deepEqual(s.missing,["6488"]);
  assert.equal(s.marketValue,810000);assert.equal(s.pricedCost,700000);
  assert.ok(Domain.insights(s).some(t=>/不是以 0 元計算/.test(t.text||t)));
});

test("P2-03 Edge quote fetch batches, retries once, and reports failed batches separately",async()=>{
  const codes=Array.from({length:40},(_,i)=>String(1101+i));
  let calls=0;const failures=new Map();
  const fetchImpl=async url=>{
    calls++;
    const asked=[...decodeURIComponent(new URL(url).searchParams.get("ex_ch")).matchAll(/tse_(\w+)\.tw/g)].map(m=>m[1]);
    const key=asked[0];
    if(key==="1116"&&!failures.get(key)){failures.set(key,1);return new Response("busy",{status:503});} // batch 2 fails once
    if(key==="1131")return new Response("down",{status:503});                                      // batch 3 always fails
    return new Response(JSON.stringify({msgArray:asked.filter(c=>c!=="1101").map(c=>({c,n:"x",z:"10.0",y:"9.5",ex:"tse"}))}),{status:200});
  };
  const r=await edgeFetchQuotes(codes,{fetchImpl,sleep:async()=>{}});
  assert.equal(calls,5,"3 batches + 1 retry for batch 2 + 1 retry for batch 3");
  assert.equal(Object.keys(r.quotes).length,29);
  assert.deepEqual(r.missing,["1101"]);
  assert.deepEqual(r.failed,codes.slice(30));
  await assert.rejects(()=>edgeFetchQuotes(["2330"],{fetchImpl:async()=>new Response("x",{status:503}),sleep:async()=>{}}),e=>e.code==="UPSTREAM_HTTP_503");
});

test("P2-04 browser quote client chunks large portfolios and keeps going when one chunk fails",async()=>{
  const Quotes=require("../finance/holdings/holdings-quotes.js");
  const saved={location:globalThis.location,fetch:globalThis.fetch};
  const bodies=[];
  globalThis.location={hostname:"127.0.0.1",search:"?quotesDev=1"};
  globalThis.fetch=async(url,opt)=>{
    const {codes}=JSON.parse(opt.body);bodies.push(codes.length);
    if(bodies.length===2)return new Response(JSON.stringify({ok:false,error:{code:"UPSTREAM_TIMEOUT"}}),{status:502});
    const quotes={};for(const c of codes)quotes[c]={code:c,price:10};
    return new Response(JSON.stringify({ok:true,quotes,missing:[],failed:[],fetchedAt:"t"}),{status:200});
  };
  try{
    const codes=Array.from({length:70},(_,i)=>String(2001+i));
    const r=await Quotes.fetchQuotes(codes);
    assert.deepEqual(bodies,[30,30,10]);
    assert.equal(Object.keys(r.quotes).length,40);
    assert.deepEqual(r.failed,codes.slice(30,60));
    globalThis.fetch=async()=>new Response(JSON.stringify({ok:false,error:{code:"UPSTREAM_TIMEOUT"}}),{status:502});
    await assert.rejects(()=>Quotes.fetchQuotes(["2330"]),e=>e.code==="UPSTREAM_TIMEOUT");
  }finally{globalThis.location=saved.location;globalThis.fetch=saved.fetch;}
});

test("P1-11 candidate SQL is additive, idempotent and keeps RLS + allowlist (static check)",()=>{
  const sql=fs.readFileSync(new URL("../finance/holdings/sql/p1-holdings-versioning-candidate.sql",import.meta.url),"utf8");
  const code=sql.split("\n").filter(l=>!l.trim().startsWith("--")).join("\n");
  assert.doesNotMatch(code,/\bdrop\s+table\b|\bdelete\s+from\b|^\s*truncate\b|\bdrop\s+column\b/im);
  assert.match(code,/add column if not exists version/);assert.match(code,/add column if not exists tax_category/);
  assert.match(code,/new\.version <> old\.version\+1/);
  assert.match(code,/create table if not exists public\.lizhi_finance_holdings_settings/);
  assert.match(code,/as restrictive for all to authenticated[\s\S]*lizhi_web_is_allowed\(\)/);
  assert.match(code,/revoke all on table public\.lizhi_finance_holdings_settings from anon/);
  assert.doesNotMatch(code,/for delete/);
  const verify=fs.readFileSync(new URL("../finance/holdings/verification/p1-isolated-verify.sql",import.meta.url),"utf8");
  assert.match(verify,/Never against production/);assert.match(verify,/HOLDINGS_P1_ISOLATED_VERIFY_PASS/);
});
