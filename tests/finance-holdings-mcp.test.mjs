import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {createRequire} from "node:module";
import * as EdgeMath from "../supabase/functions/_shared/finance-holdings-math.mjs";
import {readOwnerHoldings,holdingsReport,quotesReport} from "../supabase/functions/_shared/finance-holdings-mcp.mjs";

const require=createRequire(import.meta.url);
const Domain=require("../finance/holdings/holdings-domain.js");

const QUOTES={"2330":{code:"2330",name:"台積電",price:2140,prevClose:2260,priceSource:"last",quotedAt:"2026-12-07T06:30:00.000Z",market:"tse"},"0050":{code:"0050",name:"元大台灣50",price:91.65,prevClose:96.4,priceSource:"mid",market:"tse"}};
const HOLDINGS=[{id:"a",code:"2330",shares:1000,avgCost:1850.5},{id:"b",code:"0050",shares:2500,avgCost:98},{id:"c",code:"6488",shares:150,avgCost:610},{id:"d",code:"00679B",shares:7,avgCost:28.15}];

// Minimal PostgREST-like fake: records the filters so owner scoping can be asserted.
function fakeAdmin(rows,{error=null,settings=null,settingsError=null,rejectSelect=null}={}){
  const calls=[];
  const q={filters:[],fields:"",select(f){calls.push(["select",f]);q.fields=f;return q;},eq(k,v){calls.push(["eq",k,v]);q.filters.push(r=>r[k]===v);return q;},is(k,v){calls.push(["is",k,v]);q.filters.push(r=>(r[k]??null)===v);return q;},order(){return q;},
    limit(n){calls.push(["limit",n]);
      if(rejectSelect&&rejectSelect.test(q.fields))return Promise.resolve({data:null,error:{code:"42703",message:"column lizhi_finance_holdings.tax_category does not exist"}});
      return Promise.resolve(error?{data:null,error}:{data:rows.filter(r=>q.filters.every(f=>f(r))).slice(0,n),error:null});},
    maybeSingle(){calls.push(["maybeSingle"]);
      if(settingsError)return Promise.resolve({data:null,error:settingsError});
      return Promise.resolve({data:settings&&q.filters.every(f=>f(settings))?settings:null,error:null});}};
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
  await assert.rejects(()=>quotesReport(["invalid?"]));
  await assert.rejects(()=>quotesReport(Array.from({length:11},(_,i)=>String(1100+i))),/TOO_MANY_CODES/);
});

test("HMCP-05 MCP report uses the owner's saved fee settings, not hard-coded defaults",async()=>{
  const rows=[{user_id:"owner",id:"a",code:"2330",name:"",shares:1000,avg_cost:"1850.5",tax_category:"auto",updated_at:"t",deleted_at:null}];
  const quotes=async()=>({quotes:QUOTES,missing:[],failed:[],fetchedAt:"t"});
  const dflt=await holdingsReport({admin:fakeAdmin(rows),uid:"owner",fetchQuotesImpl:quotes});
  assert.equal(dflt.fees.source,"default");
  const own=await holdingsReport({admin:fakeAdmin(rows,{settings:{user_id:"owner",fee_discount:"0.2800",min_fee:1,version:3}}),uid:"owner",fetchQuotesImpl:quotes});
  assert.equal(own.fees.source,"owner_settings");assert.equal(own.fees.fee_discount,0.28);assert.equal(own.fees.min_fee,1);
  const web=Domain.summarize([{id:"a",code:"2330",shares:1000,avgCost:1850.5}],QUOTES,Domain.normalizeFees({feeDiscount:0.28,minFee:1}));
  assert.equal(own.totals.unrealized,web.unrealized,"MCP and web page compute the same P/L with the same settings");
  assert.ok(own.totals.unrealized>dflt.totals.unrealized);
  // Settings table not migrated yet → defaults, not a failure.
  const pre=await holdingsReport({admin:fakeAdmin(rows,{settingsError:{code:"PGRST205",message:"Could not find the table"}}),uid:"owner",fetchQuotesImpl:quotes});
  assert.equal(pre.fees.source,"default");
  await assert.rejects(()=>holdingsReport({admin:fakeAdmin(rows,{settingsError:{code:"57014",message:"timeout"}}),uid:"owner",fetchQuotesImpl:quotes}),/HOLDINGS_SETTINGS_READ_FAILED/);
});

test("HMCP-06 MCP report: no 30-code cap, partial coverage is explicit, missing never counts as 0",async()=>{
  const rows=Array.from({length:35},(_,i)=>({user_id:"owner",id:`r${i}`,code:String(1101+i),name:"",shares:1000,avg_cost:"10",tax_category:"auto",updated_at:"t",deleted_at:null}));
  let asked=null;
  const report=await holdingsReport({admin:fakeAdmin(rows),uid:"owner",fetchQuotesImpl:async codes=>{asked=codes;
    const quotes={};for(const c of codes.slice(0,33))quotes[c]={code:c,price:12,prevClose:c==="1101"?null:11,priceSource:"last",market:"tse"};
    return {quotes,missing:["1134"],failed:["1135"],fetchedAt:"t"};}});
  assert.equal(asked.length,35,"all 35 codes requested (batched by the quote core)");
  assert.equal(report.quote_status,"partial");assert.equal(report.totals.partial_valuation,true);
  assert.deepEqual(report.quote_coverage,{requested:35,priced:33,failed:["1135"],not_found:["1134"]});
  assert.equal(report.totals.market_value,33*12000,"unpriced holdings are excluded, not valued at 0");
  assert.equal(report.totals.cost,33*10000);
  assert.equal(report.totals.day_change_count,32);
  const noPrev=report.holdings.find(h=>h.code==="1101");assert.equal(noPrev.day_change,null);
  assert.equal(report.holdings.find(h=>h.code==="1135").quote_missing_reason,"quote_service_failed");
  assert.equal(report.holdings.find(h=>h.code==="1134").quote_missing_reason,"not_found");
});

test("HMCP-07 MCP reads tax category and falls back before the P1 column exists",async()=>{
  const rows=[{user_id:"owner",id:"a",code:"0050",name:"",shares:1000,avg_cost:"90",tax_category:"exempt",updated_at:"t",deleted_at:null}];
  const r=await readOwnerHoldings(fakeAdmin(rows),"owner");assert.equal(r[0].taxCategory,"exempt");
  const report=await holdingsReport({admin:fakeAdmin(rows),uid:"owner",fetchQuotesImpl:async()=>({quotes:{"0050":{code:"0050",price:100,prevClose:99,priceSource:"last"}},missing:[],failed:[],fetchedAt:"t"})});
  assert.equal(report.holdings[0].tax_class,"exempt");assert.equal(report.holdings[0].est_sell_tax,0);
  const v1=fakeAdmin([{user_id:"owner",id:"a",code:"2330",name:"",shares:1,avg_cost:"1",updated_at:"t",deleted_at:null}],{rejectSelect:/tax_category/});
  assert.equal((await readOwnerHoldings(v1,"owner"))[0].taxCategory,"auto");
  await assert.rejects(()=>readOwnerHoldings(fakeAdmin([{...rows[0],tax_category:"bogus"}]),"owner"),/INVALID_HOLDING_DATA/);
});

test("HMCP-08 migration is owner-only with allowlist and no hard delete",()=>{
  const sql=fs.readFileSync(new URL("../supabase/migrations/20261207120000_lizhi_finance_holdings.sql",import.meta.url),"utf8");
  assert.match(sql,/enable row level security/);
  assert.match(sql,/as restrictive for all to authenticated[\s\S]*lizhi_web_is_allowed\(\)/);
  for(const op of ["select","insert","update"])assert.match(sql,new RegExp(`for ${op} to authenticated`));
  assert.doesNotMatch(sql,/for delete/);assert.doesNotMatch(sql,/\bnote\b/);
  assert.match(sql,/revoke all on table public\.lizhi_finance_holdings from anon/);
});
