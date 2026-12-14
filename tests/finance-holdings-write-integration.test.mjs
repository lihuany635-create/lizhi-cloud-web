// Real isolated PostgreSQL (PGlite), never Supabase. CI pins the test-only package.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {executeFinanceHoldingWrite} from "../supabase/functions/lizhi-finance-site-mcp/finance-holdings-write-edge.mjs";
import {validateFinanceHoldingWrite} from "../supabase/functions/lizhi-finance-site-mcp/finance-holdings-write-contract.mjs";
import {executeUsValuation} from "../supabase/functions/lizhi-finance-site-mcp/finance-us-valuation-edge.mjs";
import {holdingsReport} from "../supabase/functions/_shared/finance-holdings-mcp.mjs";
const require=createRequire(import.meta.url),Store=require("../finance/holdings/holdings-store.js"),Cloud=require("../finance/holdings/holdings-cloud-sync.js");
const root=fileURLToPath(new URL("..",import.meta.url));
function expand(file){return fs.readFileSync(file,"utf8").split("\n").map(l=>l.startsWith("\\ir ")?expand(path.resolve(path.dirname(file),l.slice(4).trim())):l.startsWith("\\")?"":l).join("\n");}
const A="11111111-1111-4111-8111-111111111111",B="22222222-2222-4222-8222-222222222222";
// Limited test adapter. Each browser operation uses its own authenticated RLS transaction.
function client(pg,owner=null){
 const run=fn=>pg.transaction(async tx=>{
  await tx.exec(owner?"set local role authenticated":"set local role service_role");
  if(owner){await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[owner]);await tx.exec("set local \"test.allowed\"='true'");}
  return fn(tx);
 });
 return {auth:{getUser:async()=>({data:{user:{id:owner}},error:null})},
  async rpc(name,a){
    const holding=name==="lizhi_finance_holding_write";
    assert.ok(holding||name==="lizhi_finance_save_us_valuation");
    const sql=holding?"select public.lizhi_finance_holding_write($1,$2,$3,$4,$5,$6::jsonb) as value":
      "select public.lizhi_finance_save_us_valuation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value";
    const values=holding?[a.p_owner,a.p_request_id,a.p_action,a.p_holding_id,a.p_expected_version,JSON.stringify(a.p_fields)]:
      [a.p_owner,a.p_holding_id,a.p_expected_version,a.p_code,a.p_price,a.p_fx_buy,a.p_fx_sell,a.p_stock_at,a.p_fx_at,a.p_stock_url,a.p_fx_url];
    try{const r=await run(tx=>tx.query(sql,values));return {data:r.rows[0].value,error:null};}
    catch(e){return {data:null,error:{code:e.code,message:e.message}};}
  },
  from(table){assert.ok(["lizhi_finance_holdings","lizhi_finance_holdings_settings","lizhi_finance_us_valuations"].includes(table));
   let mode="select",cols="*",payload,filters=[],order="",single=false,limit="";
   const id=k=>{assert.match(k,/^[a-z_]+$/);return '"'+k+'"'};
   const q={select(c){cols=c;assert.match(c,/^[a-z_,]+$/);return q},eq(k,v){filters.push([k,"=",v]);return q},is(k,v){assert.equal(v,null);filters.push([k,"is",v]);return q},
    order(k){order=" order by "+id(k);return q},range(a,b){assert.ok(Number.isInteger(a)&&Number.isInteger(b));limit=` limit ${b-a+1} offset ${a}`;return q},limit(n){assert.ok(Number.isInteger(n));limit=` limit ${n}`;return q},
    insert(v){mode="insert";payload=v;return q},update(v){mode="update";payload=v;return q},maybeSingle(){single=true;return q},
    then(resolve,reject){return run(async tx=>{
     const params=[];const param=v=>{params.push(v);return "$"+params.length};
     const where=()=>filters.length?" where "+filters.map(([k,op,v])=>id(k)+(op==="is"?" is null":"="+param(v))).join(" and "):"";
     let sql;
     if(mode==="select")sql=`select ${cols} from public.${table}`+where()+order+limit;
     else if(mode==="insert")sql=`insert into public.${table} (${Object.keys(payload).map(id).join(",")}) values (${Object.values(payload).map(param).join(",")}) returning *`;
     else sql=`update public.${table} set `+Object.entries(payload).map(([k,v])=>id(k)+"="+param(v)).join(",")+where()+" returning *";
     const r=await tx.query(sql,params);return {data:single?r.rows[0]??null:r.rows,error:null};
    }).catch(e=>({data:null,error:{code:e.code,message:e.message}})).then(resolve,reject)}
   };return q;
  }
 };
}
test("HWRITE-PG complete MCP ↔ two browser devices, RLS/CAS/notes/deletion and durable replay",{skip:!process.env.HOLDINGS_PGLITE_MODULE},async()=>{
 const {PGlite}=await import(process.env.HOLDINGS_PGLITE_MODULE);const pg=new PGlite();
 try{
  await pg.exec(expand(path.join(root,"finance/budget/verification/p1-isolated-fixture.sql")));
  await pg.exec(expand(path.join(root,"supabase/migrations/20261207120000_lizhi_finance_holdings.sql")));
  await pg.exec("create role service_role nologin bypassrls;");
  await pg.exec(fs.readFileSync(path.join(root,"finance/holdings/sql/p1-holdings-versioning-candidate.sql"),"utf8"));
  await pg.exec(fs.readFileSync(path.join(root,"finance/holdings/sql/p3-holdings-writes-candidate.sql"),"utf8"));
  await pg.exec(fs.readFileSync(path.join(root,"finance/holdings/sql/us-fractional-portfolio-candidate.sql"),"utf8"));
  await pg.exec("grant select on public.lizhi_finance_holdings_settings to service_role");
  const admin=client(pg),request_id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const write=(name,args)=>{const v=validateFinanceHoldingWrite(name,args);assert.equal(v.ok,true);return executeFinanceHoldingWrite({db:admin,owner:A},name,v.args)};
  const input={request_id,code:"0050",shares:1000,avg_cost:90,tax_category:"auto"};
  const created=await write("finance_holding_create",input);const hid=created.holding.id;
  assert.equal(created.holding.version,1);assert.equal(created.read_back_verified,true);
  // A brand-new executor/client shares the persistent SQL request journal.
  const replay=await executeFinanceHoldingWrite({db:client(pg),owner:A},"finance_holding_create",validateFinanceHoldingWrite("finance_holding_create",input).args);
  assert.equal(replay.status,"already_applied");assert.equal(replay.holding.id,hid);
  const device=()=>{const store=Store.create({backend:Store.memoryBackend(),owner:async()=>A});return {store,sync:Cloud.create({store,client:client(pg,A),owner:async()=>A})}};
  const d1=device(),d2=device();await d1.sync.sync();await d2.sync.sync();
  assert.equal((await d1.store.list()).find(h=>h.id===hid).version,1);
  await d1.store.save({code:"0050",shares:"2000",avgCost:"90",note:"私人備註不得上雲",taxCategory:"stock"},{id:hid});
  assert.equal((await d1.sync.sync()).state,"ok");
  const report=await holdingsReport({admin,uid:A,fetchQuotesImpl:async()=>({quotes:{},failed:[],fetchedAt:"now"})});
  assert.equal(report.holdings[0].id,hid);assert.equal(report.holdings[0].version,2);assert.equal(report.holdings[0].shares,2000);
  assert.ok(!JSON.stringify(report).includes("私人備註"));
  await d2.store.save({code:"0050",shares:"3",avgCost:"90",taxCategory:"auto"},{id:hid});
  const edit=await write("finance_holding_update",{request_id:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",holding_id:hid,expected_version:2,fields:{shares:3000}});
  assert.equal(edit.holding.version,3);assert.equal(edit.holding.tax_category,"stock");
  assert.equal((await d2.sync.sync()).state,"conflict");assert.equal((await d2.store.conflicts())[0].shares,3);
  await d1.sync.sync();assert.equal((await d1.store.list()).find(h=>h.id===hid).shares,3000);assert.equal((await d1.store.list()).find(h=>h.id===hid).note,"私人備註不得上雲");
  assert.deepEqual((await client(pg,B).from("lizhi_finance_holdings").select("id").eq("user_id",A)).data,[]);
  await assert.rejects(()=>write("finance_holding_delete",{request_id:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",holding_id:hid,expected_version:2}),e=>e.code==="HOLDINGS_VERSION_CONFLICT");
  const removed=await write("finance_holding_delete",{request_id:"dddddddd-dddd-4ddd-8ddd-dddddddddddd",holding_id:hid,expected_version:3});
  assert.equal(removed.holding.version,4);assert.ok(removed.current_holding.deleted_at);
  await d1.sync.sync();assert.deepEqual(await d1.store.list(),[]);
  assert.equal((await holdingsReport({admin,uid:A})).holdings.length,0);
  assert.equal((await pg.query("select count(*) as n from public.lizhi_finance_holding_requests")).rows[0].n,3);
  // Add the migration after a fully exercised existing account; then verify U.S. cloud round-trip.
  await pg.exec(expand(path.join(root,"finance/holdings/sql/us-fractional-portfolio-candidate.sql")));
  await pg.exec(expand(path.join(root,"supabase/migrations/20261208020000_lizhi_finance_us_valuation_snapshots.sql")));
  const us=await write("finance_holding_create",{request_id:"eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",code:"US:AAPL",shares:10,avg_cost:120,tax_category:"auto"});
  assert.equal(us.read_back_verified,true);
  const usId=us.holding.id;
  await d1.sync.sync();
  assert.equal((await d1.store.list()).find(h=>h.id===usId).avgCost,120);
  await d1.store.save({code:"US:AAPL",shares:11,avgCost:120,taxCategory:"auto"},{id:usId});
  assert.equal((await d1.sync.sync()).state,"ok");
  const d3=device();await d3.sync.sync();
  assert.equal((await d3.store.list()).find(h=>h.id===usId).shares,11);
  const time=new Date().toISOString(),q={price:150,currency:"USD",quotedAt:time,fx:{pair:"USD/TWD",rate:32.25,at:time,source:"twelve-data"}};
  const make=fxQuote=>holdingsReport({admin,uid:A,fetchQuotesImpl:async()=>({quotes:{"US:AAPL":fxQuote},fetchedAt:time})});
  const usd=await make(q);
  assert.equal(usd.holdings[0].native_cost,1320);assert.equal(usd.holdings[0].native_market_value,1650);
  assert.equal(usd.totals.market_value,53212.5);
  const noFx=await make({...q,fx:null});
  assert.equal(noFx.totals.market_value,null);assert.deepEqual(noFx.quote_coverage.missing_fx,["US:AAPL"]);
  assert.equal(noFx.holdings[0].native_market_value,1650);
  const stock={code:"US:AAPL",price_usd:150,as_of:time,url:"https://www.nasdaq.com/market-activity/stocks/aapl/real-time?time=1"};
  const fx={spot_buy:32.2,spot_sell:32.3,as_of:time,url:"https://rate.bot.com.tw/xrt/"};
  const refresh=(input={stock,fx},version=2,owner=A)=>executeUsValuation({db:admin,owner},
   {holding_id:usId,expected_version:version,...input});
  const saved=await refresh();
  assert.equal(saved.read_back_verified,true);assert.equal(Number(saved.valuation.market_value_twd),53213);
  assert.deepEqual((await refresh()).valuation,saved.valuation,"same data is idempotent");
  await assert.rejects(()=>refresh({stock,fx:null}),/VALUATION_INVALID_ARGS/);
  await assert.rejects(()=>refresh({stock:{...stock,price_usd:149},fx}),/VALUATION_STALE_OR_CONFLICT/);
  await assert.rejects(()=>refresh(undefined,1),/VALUATION_HOLDING_CHANGED/);
  await assert.rejects(()=>refresh(undefined,2,B),/VALUATION_HOLDING_NOT_FOUND/);
  assert.equal((await pg.query("select count(*) n from public.lizhi_finance_us_valuations")).rows[0].n,1);
  const snapshots=await d1.sync.readUsValuations();
  assert.equal(snapshots[usId].fx.rate,32.25);
  assert.deepEqual((await client(pg,B).from("lizhi_finance_us_valuations").select("holding_id").eq("user_id",A)).data,[]);
  assert.equal((await make({...q,fx:null})).totals.market_value,53212.5,"a saved snapshot survives a later market failure");
  assert.equal((await d1.store.list()).find(h=>h.id===usId).avgCost,120);
  await write("finance_holding_update",{request_id:"ffffffff-ffff-4fff-8fff-ffffffffffff",holding_id:usId,expected_version:2,fields:{shares:12}});
  assert.deepEqual(await d1.sync.readUsValuations(),{},"RLS hides snapshots from a prior holding version");
  assert.equal((await make({...q,fx:null})).totals.market_value,null);

  // New US fraction/fee candidate: true SQL, durable journal, two devices and owner isolation.
  const ledgerBefore=(await pg.query("select count(*) n from public.lizhi_finance_records")).rows[0].n;
  const fee={broker:'Isolated',rate:0.001,perShare:0.005,minimum:1,flat:0.1,regulatoryRate:0.00002};
  const fractionArgs={request_id:crypto.randomUUID(),code:'VOO',shares:0.125001,avg_cost:120.1234,tax_category:'auto',fee_schedule:fee};
  const f=await write('finance_holding_create',fractionArgs),fid=f.holding.id;
  assert.equal(f.holding.shares,0.125001);assert.deepEqual(f.holding.fee_schedule,fee);assert.equal(f.holding.version,1);
  assert.equal((await write('finance_holding_create',fractionArgs)).status,'already_applied');
  const d4=device();await d4.sync.sync();const local=(await d4.store.list()).find(h=>h.id===fid);
  assert.equal(local.shares,0.125001);assert.deepEqual(local.feeSchedule,fee);
  await d4.store.save({...local,shares:0.250001,note:'fraction-private'}, {id:fid});assert.equal((await d4.sync.sync()).state,'ok');
  const cloudFraction=(await holdingsReport({admin,uid:A,fetchQuotesImpl:async()=>({quotes:{}})})).holdings.find(h=>h.id===fid);
  assert.equal(cloudFraction.shares,0.250001);assert.equal(cloudFraction.version,2);assert.ok(!JSON.stringify(cloudFraction).includes('fraction-private'));
  const editFraction={request_id:crypto.randomUUID(),holding_id:fid,expected_version:2,fields:{shares:0.5,fee_schedule:null}};
  const f3=await write('finance_holding_update',editFraction);assert.equal(f3.holding.version,3);assert.equal(f3.holding.fee_schedule,null);
  await assert.rejects(()=>write('finance_holding_update',{...editFraction,request_id:crypto.randomUUID()}),e=>e.code==='HOLDINGS_VERSION_CONFLICT');
  await assert.rejects(()=>executeFinanceHoldingWrite({db:admin,owner:B},'finance_holding_update',validateFinanceHoldingWrite('finance_holding_update',{...editFraction,request_id:crypto.randomUUID(),expected_version:3}).args));
  await assert.rejects(()=>pg.query("update public.lizhi_finance_holdings set shares=0.1234567 where id=$1",[fid]),/HOLDINGS_INVALID_ARGS/);
  await assert.rejects(()=>pg.query("update public.lizhi_finance_holdings set fee_schedule=$1::jsonb where id=$2",[JSON.stringify({...fee,user_id:B}),fid]),/HOLDINGS_INVALID_ARGS/);
  await write('finance_holding_delete',{request_id:crypto.randomUUID(),holding_id:fid,expected_version:3});
  const afterDelete=await pg.query('select version,deleted_at,shares from public.lizhi_finance_holdings where id=$1',[fid]);
  assert.equal(Number(afterDelete.rows[0].version),4);assert.ok(afterDelete.rows[0].deleted_at);assert.equal(Number(afterDelete.rows[0].shares),0.5);
  await d4.sync.sync();assert.ok(!(await d4.store.list()).some(h=>h.id===fid));
  // Previously successful receipt remains immutable after later edits/deletion, current state is read back separately.
  const oldReplay=await write('finance_holding_create',fractionArgs);assert.equal(oldReplay.holding.version,1);assert.equal(oldReplay.current_holding.version,4);assert.ok(oldReplay.current_holding.deleted_at);
  assert.equal((await pg.query("select count(*) n from public.lizhi_finance_records")).rows[0].n,ledgerBefore);
  // Public quote cache permissions, allowlist, monotonic source timestamps and batch safety.
  await pg.exec(fs.readFileSync(path.join(root,'finance/holdings/sql/us-public-market-cache-candidate.sql'),'utf8'));
  const sourceAt=new Date().toISOString(),payload={code:'US:VOO',currency:'USD',price:123,source:'yahoo-finance',quotedAt:sourceAt,cachedAt:sourceAt};
  await pg.query('select public.lizhi_finance_public_market_cache_batch($1::jsonb)',[JSON.stringify({'US:VOO':payload})]);
  await pg.query('select public.lizhi_finance_public_market_cache_batch($1::jsonb)',[JSON.stringify({'US:VOO':{...payload,price:1,quotedAt:new Date(Date.now()-3600000).toISOString()}})]);
  assert.equal((await pg.query("select payload from public.lizhi_finance_public_market_cache where symbol='US:VOO'")).rows[0].payload.price,123);
  await assert.rejects(()=>pg.query('select public.lizhi_finance_public_market_cache_batch($1::jsonb)',[JSON.stringify({'US:VOO':{...payload,owner_id:A}})]),/MARKET_CACHE_INVALID/);
  assert.equal((await pg.query("select has_table_privilege('authenticated','public.lizhi_finance_public_market_cache','select') as allowed")).rows[0].allowed,false);
  assert.equal((await pg.query("select has_function_privilege('authenticated','public.lizhi_finance_public_market_cache_batch(jsonb)','execute') as allowed")).rows[0].allowed,false);


  // Reported decimal client regression, exercised against real isolated SQL and verified readback.
  const decimalInput={request_id:crypto.randomUUID(),code:'SPCX',shares:19,avg_cost:147.2,tax_category:'auto',fee_schedule:{broker:'Synthetic precision test',rate:0.001425,perShare:1e-8,minimum:0,flat:0.1,regulatoryRate:3e-8}};
  const decimalCreated=await write('finance_holding_create',decimalInput);
  assert.equal(decimalCreated.read_back_verified,true);assert.equal(Number(decimalCreated.holding.avg_cost),147.2);assert.equal(Number(decimalCreated.holding.shares),19);
  assert.equal((await write('finance_holding_create',decimalInput)).status,'already_applied');
  const decimalEdited=await write('finance_holding_update',{request_id:crypto.randomUUID(),holding_id:decimalCreated.holding.id,expected_version:1,fields:{avg_cost:147.2345,shares:1e-6,fee_schedule:decimalInput.fee_schedule}});
  assert.equal(decimalEdited.read_back_verified,true);assert.equal(Number(decimalEdited.current_holding.avg_cost),147.2345);assert.equal(Number(decimalEdited.current_holding.shares),1e-6);assert.equal(decimalEdited.current_holding.version,2);
  assert.equal(decimalEdited.current_holding.fee_schedule.perShare,1e-8);
  await assert.rejects(()=>write('finance_holding_update',{request_id:crypto.randomUUID(),holding_id:decimalCreated.holding.id,expected_version:1,fields:{avg_cost:147.2}}),e=>e.code==='HOLDINGS_VERSION_CONFLICT');
  const decimalRemote=await holdingsReport({admin,uid:A,fetchQuotesImpl:async()=>({quotes:{}})});
  assert.equal(decimalRemote.holdings.find(h=>h.id===decimalCreated.holding.id).shares,1e-6);
  const d5=device();assert.equal((await d5.sync.sync()).state,'ok');assert.equal((await d5.store.list()).find(h=>h.id===decimalCreated.holding.id).shares,1e-6);
  const invalidRpc=await admin.rpc('lizhi_finance_holding_write',{p_owner:A,p_request_id:crypto.randomUUID(),p_action:'update',p_holding_id:decimalCreated.holding.id,p_expected_version:2,p_fields:{avg_cost:147.20001}});
  assert.ok(invalidRpc.error);assert.match(invalidRpc.error.message,/HOLDINGS_INVALID_ARGS/);
  assert.equal((await pg.query('select count(*) n from public.lizhi_finance_records')).rows[0].n,ledgerBefore);

 }finally{await pg.close();}
});

test("HK-PG add HKD holding, browser sync, CAS market guard and private HKD cache",{skip:!process.env.HOLDINGS_PGLITE_MODULE},async()=>{
 const {PGlite}=await import(process.env.HOLDINGS_PGLITE_MODULE);const pg=new PGlite();
 try{
  for(const file of ["finance/budget/verification/p1-isolated-fixture.sql","supabase/migrations/20261207120000_lizhi_finance_holdings.sql"]) await pg.exec(expand(path.join(root,file)));
  await pg.exec("create role service_role nologin bypassrls");
  for(const file of ["p1-holdings-versioning-candidate.sql","p3-holdings-writes-candidate.sql","us-fractional-portfolio-candidate.sql","us-public-market-cache-candidate.sql","hk-holdings-candidate.sql"])
   await pg.exec(expand(path.join(root,"finance/holdings/sql",file)));
  await pg.exec("grant select on public.lizhi_finance_holdings_settings to service_role");
  const admin=client(pg);
  const input={request_id:"531d26f8-4038-4443-8742-7431d616173c",code:"0076.HK",shares:40000,avg_cost:.21,tax_category:"auto"};
  const valid=validateFinanceHoldingWrite("finance_holding_create",input);
  assert.ok(valid.ok);
  const result=await executeFinanceHoldingWrite({db:admin,owner:A},"finance_holding_create",valid.args);
  assert.equal(result.read_back_verified,true);assert.equal(result.holding.code,"HK:0076");assert.equal(result.ledger_changed,false);
  const holding_id=result.holding.id;
  const store=Store.create({backend:Store.memoryBackend(),owner:async()=>A});
  const sync=Cloud.create({store,client:client(pg,A),owner:async()=>A});
  assert.equal((await sync.sync()).state,"ok");assert.equal((await store.list())[0].shares,40000);
  await store.save({code:"HK:76",shares:41000,avgCost:.21,taxCategory:"auto"},{id:holding_id});
  assert.equal((await sync.sync()).state,"ok");
  const newVer=(await store.list())[0].version;
  const badMarket=validateFinanceHoldingWrite("finance_holding_update",{request_id:"531d26f8-4038-4443-8742-7431d616173d",holding_id,expected_version:newVer,fields:{code:"0076"}});
  await assert.rejects(()=>executeFinanceHoldingWrite({db:admin,owner:A},"finance_holding_update",badMarket.args),e=>e.code==="HOLDINGS_INVALID_ARGS");
  const badShares=validateFinanceHoldingWrite("finance_holding_update",{request_id:"531d26f8-4038-4443-8742-7431d616173e",holding_id,expected_version:newVer,fields:{shares:1.5}});
  await assert.rejects(()=>executeFinanceHoldingWrite({db:admin,owner:A},"finance_holding_update",badShares.args),e=>/HOLDINGS_/.test(e.code));
  assert.deepEqual((await client(pg,B).from("lizhi_finance_holdings").select("id").eq("user_id",A)).data,[]);
  const now=new Date().toISOString();
  const fx={pair:"HKD/TWD",rate:4.2,at:now,source:"yahoo-finance",cachedAt:now};
  const q={code:"HK:0076",currency:"HKD",price:.2,quotedAt:now,exchange:"HKG",instrument:"stock",source:"yahoo-finance",fx};
  const report=await holdingsReport({admin,uid:A,market:"HK",fetchQuotesImpl:async()=>({quotes:{"HK:0076":q},fetchedAt:now})});
  assert.equal(report.holdings[0].native_cost,8610);assert.equal(report.totals.market_value,34440);assert.equal(report.holdings[0].hkd_twd.rate,4.2);
  await pg.query("select public.lizhi_finance_public_market_cache_put('HKD/TWD',$1::jsonb)",[JSON.stringify(fx)]);
  await pg.query("select public.lizhi_finance_public_market_cache_put('HK:0076',$1::jsonb)",[JSON.stringify({code:"HK:0076",currency:"HKD",price:.2,quotedAt:now,source:"yahoo-finance"})]);
  assert.equal((await pg.query("select count(*) n from public.lizhi_finance_public_market_cache where symbol like 'HK%'")).rows[0].n,2);
  await assert.rejects(()=>pg.query("select public.lizhi_finance_public_market_cache_put('HKD/TWD',$1::jsonb)",[JSON.stringify({...fx,pair:"USD/TWD"})]),/MARKET_CACHE_INVALID/);
  await assert.rejects(()=>pg.transaction(async tx=>{await tx.exec("set local role authenticated");await tx.query("select symbol from public.lizhi_finance_public_market_cache");}),/permission denied/);
 }finally{await pg.close();}
});
