import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {createMarketQuotes,normalizeUsQuote,normalizeUsdTwd,normalizeMarketCodes} from "../supabase/functions/lizhi-finance-quotes/overseas-quotes.mjs";
import {handleQuoteRequest} from "../supabase/functions/lizhi-finance-quotes/quote-core.mjs";
import {validateFinanceHoldingWrite} from "../supabase/functions/lizhi-finance-site-mcp/finance-holdings-write-contract.mjs";
import * as Edge from "../supabase/functions/_shared/finance-holdings-math.mjs";
const require=createRequire(import.meta.url);
const H=require("../finance/holdings/holdings-domain.js"),A=require("../finance/domain/finance-domain.js");
const Ui=require("../finance/holdings/holdings-ui.js"),Store=require("../finance/holdings/holdings-store.js");
const now=Date.parse("2026-12-07T21:30:00Z"),stamp=now/1000,iso=new Date(now).toISOString();
const US={id:"us",code:"US:AAPL",shares:10,avgCost:120,taxCategory:"auto"};
const TW={id:"tw",code:"0050",shares:100,avgCost:50};
const raw={symbol:"AAPL",currency:"USD",exchange:"NASDAQ",close:"150",timestamp:stamp};
const fxRaw={symbol:"USD/TWD",rate:32.25,timestamp:stamp};
const fx=normalizeUsdTwd(fxRaw,now);
const usQuote={...normalizeUsQuote(US.code,raw,now),fx};
const twQuote={price:55,prevClose:54};
test("US and Taiwan positions preserve native values and sum market value in TWD",()=>{
 const quotes={[US.code]:usQuote,[TW.code]:twQuote},s=H.summarize([US,TW],quotes,undefined,now);
 assert.equal(s.rows[0].nativeCost,1200);
 assert.equal(s.rows[0].nativeMarketValue,1500);
 assert.equal(s.rows[0].fx.rate,32.25);
 assert.equal(s.rows[0].sellTax,null);
 assert.equal(s.rows[0].dayChange,null);
 assert.equal(s.marketValue,53875);
 assert.deepEqual({...s,rows:s.rows.map(({note,...r})=>r)},Edge.summarize([US,TW],quotes,undefined,now), "Edge and app valuations agree");
});
test("total assets add the USD holding once, with manual estimate excluded by its existing setting",()=>{
 const holdings=H.summarize([US],{[US.code]:usQuote},undefined,now);
 const a=A.calculateAssetOverview([{id:"cash",initialBalance:1000},{id:"manual-stock",initialBalance:50000,includeInAssets:false}],[{id:"cc"}],[{type:"credit_card_purchase",creditCardId:"cc",amount:250}],holdings);
 assert.equal(a.assets,49375);assert.equal(a.netWorth,49125);
});
test("missing, stale, malformed, and reversed FX never enter TWD totals",()=>{
 for(const rate of [null,{...fx,rate:NaN},{...fx,pair:"TWD/USD"},{...fx,at:"2026-10-30T00:00:00Z"},{...fx,source:"other"}]){
  const s=H.summarize([US,TW],{[US.code]:{...usQuote,fx:rate},[TW.code]:twQuote},undefined,now);
  assert.equal(s.rows[0].nativeMarketValue,1500);
  assert.equal(s.rows[0].missingReason,"usd_twd_missing");
  assert.equal(s.partial,true);assert.equal(s.marketValue,5500);
 }
 const s=H.summarize([US],{[US.code]:{...usQuote,quotedAt:"2026-10-30T00:00:00Z"}},undefined,now);
 assert.equal(s.pricedCount,0);assert.equal(s.rows[0].missingReason,"us_quote_missing");
});
test("provider verifies exact symbol, venue, currency, quote age and FX direction",()=>{
 for(const patch of [{symbol:"OTHER"},{currency:"TWD"},{exchange:"TSX"},{close:"NaN"},{timestamp:stamp+3600},{timestamp:stamp-7*86400}])
  assert.equal(normalizeUsQuote(US.code,{...raw,...patch},now),null);
 for(const patch of [{symbol:"TWD/USD"},{rate:0},{timestamp:0}])
  assert.equal(normalizeUsdTwd({...fxRaw,...patch},now),null);
 assert.deepEqual(normalizeMarketCodes(["0050","us:brk.b","US:BRK.B"]),["0050","US:BRK.B"]);
 assert.deepEqual(normalizeMarketCodes(["SPACEX"]),["US:SPACEX"]);
 assert.throws(()=>normalizeMarketCodes(["US:AAPL?x=1"]));
});
test("US data uses fixed host, only ticker/FX request, shares no holding identifiers, caches on repeat",async()=>{
 const calls=[];
 const provider=createMarketQuotes({apiKey:"test-only",now:()=>now,fetchTw:async()=>({quotes:{"0050":twQuote},missing:[],failed:[]}),fetchImpl:async u=>{calls.push(u);return Response.json(u.pathname==="/quote"?raw:fxRaw);}});
 const a=await provider(["0050","US:AAPL"]),b=await provider(["US:AAPL"]);
 assert.equal(a.quotes["US:AAPL"].fx.rate,32.25);
 assert.deepEqual(a.quotes["US:AAPL"],b.quotes["US:AAPL"]);
 assert.equal(calls.length,2);
 assert.ok(calls.every(c=>c.host==="api.twelvedata.com"&&[...c.searchParams.keys()].every(k=>["symbol","apikey","country"].includes(k))));
 assert.doesNotMatch(JSON.stringify(a),/test-only/);
});
test("provider error or missing credentials still allows Taiwan estimates, missing FX preserves USD",async()=>{
 const opts={now:()=>now,fetchTw:async()=>({quotes:{"0050":twQuote}})};
 const no=await createMarketQuotes(opts)(["0050",US.code]);
 assert.deepEqual(no.failed,[US.code]);assert.equal(no.quotes["0050"].price,55);
 const partial=await createMarketQuotes({...opts,apiKey:"test",fetchImpl:async u=>u.pathname==="/quote"?Response.json(raw):new Response("",{status:429})})([US.code]);
 assert.equal(partial.quotes[US.code].price,150);assert.equal(partial.quotes[US.code].fx,null);
});
test("quote Edge still checks owner before any overseas request",async()=>{
 let invoked=0;
 const req=(token)=>new Request("https://local.invalid",{method:"POST",headers:{authorization:"Bearer "+token},body:JSON.stringify({codes:[US.code]})});
 const options={ownerUid:"my-user",verifyUser:async t=>({id:t,allowed:true}),normalize:normalizeMarketCodes,fetchMarketQuotes:async()=>{invoked++;return {quotes:{[US.code]:usQuote},missing:[],failed:[]};}};
 assert.equal((await handleQuoteRequest(req("other"),options)).status,403);assert.equal(invoked,0);
 assert.equal((await handleQuoteRequest(req("my-user"),options)).status,200);assert.equal(invoked,1);
});
test("holding inputs use explicit market and forbid Taiwan tax treatment and market switches",async()=>{
 const data={...US};assert.equal(H.validateHolding({...data,code:"us:aapl"}).code,US.code);
 assert.throws(()=>H.validateHolding({...data,taxCategory:"etf"}),/美股/);
 const store=Store.create({backend:Store.memoryBackend()}),saved=await store.save(data);
 await assert.rejects(()=>store.save({...data,code:"2330"},{id:saved.id}),/市場幣別/);
 const v=validateFinanceHoldingWrite("finance_holding_create",{request_id:"33333333-3333-4333-8333-333333333333",code:"us:aapl",shares:10,avg_cost:120,tax_category:"auto"});
 assert.equal(v.args.fields.code,US.code);
});
test("holdings page renders USD price, FX provenance and missing FX states",async()=>{
 const store=Store.create({backend:Store.memoryBackend()});await store.save(US);
 let quote=usQuote;
 const ui=Ui.create({store,now:()=>new Date(now),quotes:{fetchQuotes:async()=>({quotes:{[US.code]:quote},fetchedAt:iso,failed:[]})}});
 await ui.load();await new Promise(setImmediate);
 let html=ui.render();
 assert.match(html,/US\$150/);assert.match(html,/USD\/TWD 32\.25/);assert.match(html,/twelve-data/);
 quote={...usQuote,fx:null};await ui.refresh();html=ui.render();
 assert.match(html,/過期估值/);assert.match(html,/原幣市值 US\$1,500/);
 assert.equal(ui.assetValuation().pricedCount,1);assert.equal(ui.assetValuation().completeMarketValue,null);
});
