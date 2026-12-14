import {createRequire} from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseYahooChart,canonicalSymbol,createAutomaticMarketQuotes,validCached} from '../supabase/functions/lizhi-finance-quotes/automatic-us-quotes.mjs';
import {summarize as edge} from '../supabase/functions/_shared/finance-holdings-math.mjs';
import {validateFinanceHoldingsTool} from '../supabase/functions/lizhi-finance-site-mcp/finance-holdings-site-contract.mjs';
import {validateFinanceHoldingWrite} from '../supabase/functions/lizhi-finance-site-mcp/finance-holdings-write-contract.mjs';
import {handleMcp} from '../finance/sites/accounts-us-release/worker.mjs';
const require=createRequire(import.meta.url), browser=require('../finance/holdings/holdings-domain.js');
const now=Date.parse("2026-12-14T15:00:00Z"), iso=new Date(now).toISOString(), stamp=now/1000;
const chart=(x,more={})=>({chart:{result:[{meta:{regularMarketTime:stamp,regularMarketPrice:.2,...x},...more}]}});
const stock={symbol:"0076.HK",currency:"HKD",exchangeName:"HKG",instrumentType:"EQUITY"};
const quote=parseYahooChart("HK:0076",chart(stock),now),fxBody=chart({symbol:"HKDTWD=X",currency:"TWD",exchangeName:"CCY",instrumentType:"CURRENCY",regularMarketPrice:4.2});
const fx=parseYahooChart("HKD/TWD",fxBody,now);
const row={code:"0076.HK",shares:40000,avgCost:0.21,taxCategory:"auto"};
test("HK aliases retain leading zero and do not confuse a Taiwan code",()=>{
 for(const s of ["0076.HK","00076.hk","HK:0076","hk:76","HK0076"]) {
  assert.equal(canonicalSymbol(s),"HK:0076"); if(s!=="HK0076")assert.equal(browser.validateHolding({...row,code:s}).code,"HK:0076");
 }
 for(const s of ["HK:80076","0000.HK","HK:0000","HK:foo","0076.HK?x"]) {
  assert.equal(canonicalSymbol(s),null);assert.throws(()=>browser.validateHolding({...row,code:s}));
 }
 assert.equal(canonicalSymbol("0076"),"0076");
 assert.throws(()=>browser.validateHolding({...row,shares:1.5}));
 assert.throws(()=>browser.validateHolding({...row,taxCategory:"stock"}),/港股/);
});
test("only exact HKD-counter securities and direct HKD/TWD reference exchange are accepted",()=>{
 assert.equal(quote.currency,"HKD");assert.equal(fx.rate,4.2);
 for(const patch of [{currency:"CNY"},{exchangeName:"NYQ"},{symbol:"0076"},{instrumentType:"INDEX"},{regularMarketTime:stamp-8*86400}])
  assert.equal(parseYahooChart("HK:0076",chart({...stock,...patch}),now),null);
 assert.equal(parseYahooChart("HKD/TWD",chart({symbol:"TWDHKD=X",currency:"HKD",exchangeName:"CCY",instrumentType:"CURRENCY"}),now),null);
 assert.equal(parseYahooChart("HKD/TWD",chart({symbol:"HKDTWD=X",currency:"TWD",exchangeName:"CCY",instrumentType:"CURRENCY",regularMarketPrice:42}),now),null);
 assert.equal(parseYahooChart("HK:0076",chart(stock,{timestamp:[stamp-86400,stamp],indicators:{quote:[{close:[.19,.2]}]}}),now).prevClose,.19);
});
test("HKD lot exactly 8,400, converts once and safely omits missing, stale or mismatched FX",()=>{
 const hk=browser.validateHolding(row),sample={[hk.code]:{...quote,fx}};
 const summary=browser.summarize([hk],sample,undefined,now);
 assert.deepEqual(summary,edge([hk],sample,undefined,now));
 assert.equal(summary.rows[0].nativeCost,8400);
 assert.equal(summary.rows[0].nativeMarketValue,8000);
 assert.equal(summary.marketValue,33600);assert.equal(summary.pricedCost,35280);
 assert.equal(summary.unrealized,-1680);assert.equal(summary.unrealizedBasis,"before_fees");assert.equal(summary.netValue,null);
 for(const next of [null,{...fx,stale:true},{...fx,pair:"USD/TWD"},{...fx,rate:NaN}]){
  const s=browser.summarize([hk],{[hk.code]:{...quote,fx:next}},undefined,now);
  assert.equal(s.rows[0].nativeMarketValue,8000);assert.equal(s.pricedCount,0);assert.equal(s.marketValue,0);assert.equal(s.completeMarketValue,null);assert.equal(s.partial,true);
 }
});
test("quote retrieval uses exact public symbols only; separate HK FX and safe cache",async()=>{
 const seen=[],saves={};
 const provider=createAutomaticMarketQuotes({now:()=>now,fetchImpl:async url=>{
  seen.push(url);return Response.json(url.pathname.endsWith("0076.HK")?chart(stock):fxBody);
 },cacheAdapter:{loadMany:async ()=>({}),saveMany:async rows=>Object.assign(saves,rows)}});
 const q=await provider(["HK:76","0076.HK"]);
 assert.equal(q.quotes["HK:0076"].fx.pair,"HKD/TWD");assert.equal(seen.length,2);
 assert.ok(seen.every(u=>u.hostname==="query1.finance.yahoo.com"&&[...u.searchParams.keys()].join(",")==="interval,range"));
 assert.ok(validCached("HK:0076",saves["HK:0076"],now));assert.ok(validCached("HKD/TWD",saves["HKD/TWD"],now));
});
test("owner MCP validates HK commands; private Site forwards safe canonical fields",async()=>{
 assert.equal(validateFinanceHoldingsTool("finance_holdings",{market:"HK"}).ok,true);
 assert.deepEqual(validateFinanceHoldingsTool("finance_stock_quotes",{codes:["0076.HK"]}).args.codes,["HK:0076"]);
 const input={request_id:"aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa",code:"0076.HK",shares:40000,avg_cost:.21,tax_category:"auto"};
 assert.equal(validateFinanceHoldingWrite("finance_holding_create",input).args.fields.code,"HK:0076");
 assert.equal(validateFinanceHoldingWrite("finance_holding_create",{...input,tax_category:"stock"}).ok,false);
 assert.equal(validateFinanceHoldingWrite("finance_holding_create",{...input,shares:1.5}).ok,false);
 const req=new Request("https://original.invalid/mcp",{method:"POST",headers:{"oai-authenticated-user-id":"owner","oai-authenticated-user-email":"owner@example.com"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"finance_holding_create",arguments:input}})});
 let requests=0;
 const resp=await handleMcp(req,{SITE_FINANCE_OWNER_EMAIL:"owner@example.com",LIZHI_FINANCE_SITE_MCP_TOKEN:"a".repeat(64),SITE_FINANCE_HOLDINGS_WRITE_ENABLED:"true"},async(_u,o)=>{
  const b=JSON.parse(typeof o.body==="string"?o.body:new TextDecoder().decode(o.body));
  assert.equal(b.params.arguments.code,"0076.HK");requests++;
  return Response.json({jsonrpc:"2.0",id:1,result:{content:[{type:"text",text:"unit-test only"}]}});
 });
 assert.equal(requests,1);assert.equal((await resp.json()).result.isError,undefined);
});
