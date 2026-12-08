import test from "node:test";
import assert from "node:assert/strict";
import {US_VALUATION_TOOL,validateUsValuation} from "../supabase/functions/lizhi-finance-site-mcp/finance-us-valuation-contract.mjs";
import {US_VALUATION_TOOL as SiteTool,validateUsValuation as siteValidate} from "../finance/sites/holdings-p3-candidate/worker.mjs";
import {executeUsValuation} from "../supabase/functions/lizhi-finance-site-mcp/finance-us-valuation-edge.mjs";
import {handleFinanceSiteRequest} from "../supabase/functions/lizhi-finance-site-mcp/edge-core.mjs";
const owner="11111111-1111-4111-8111-111111111111",token="a".repeat(64);
const now=Date.parse("2026-12-07T16:00:00Z"),iso=new Date(now).toISOString();
const stock={code:"US:AAPL",price_usd:100,as_of:iso,url:"https://www.nasdaq.com/market-activity/stocks/aapl"};
const fx={spot_buy:32.9,spot_sell:33.1,as_of:iso,url:"https://rate.bot.com.tw/xrt/"};
const args={holding_id:"h1",expected_version:2,stock,fx},name=US_VALUATION_TOOL.name;
const row={holding_id:"h1",holding_version:2,code:"US:AAPL",shares:10,price_usd:100,usd_twd:33,fx_spot_buy:32.9,fx_spot_sell:33.1,
 stock_as_of:iso,fx_as_of:iso,provider:"assistant-public-sources",stock_url:stock.url,fx_url:fx.url,saved_at:iso,market_value_twd:33000};
function fake({receipt=row,readback=row}={}){
 const calls=[];return {calls,from(){
  const q={select(){return q;},eq(k,v){calls.push([k,v]);return q;},maybeSingle:async()=>({data:readback})};return q;
 },rpc:async(n,v)=>{calls.push([n,v]);return {data:receipt};}};
}
const req=(method,name,args)=>new Request("https://edge.invalid",{method:"POST",headers:{authorization:"Bearer "+token},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params:{name,arguments:args}})});
test("candidate schemas agree; no arbitrary total, ratio or owner inputs accepted",()=>{
 assert.deepEqual(US_VALUATION_TOOL,SiteTool);assert.deepEqual(validateUsValuation(args),siteValidate(args));
 for(const k of ["usd_twd","price_usd","owner_id","amount","shares"])assert.equal(validateUsValuation({...args,[k]:33}).ok,false);
});
test("bound URLs to market/symbol and the central FX source; reject malformed prices and dates",()=>{
 for(const bad of [
  {...args,stock:{...stock,url:"https://www.nasdaq.com/market-activity/stocks/msft"}},
  {...args,stock:{...stock,url:"https://evil.example/market-activity/stocks/aapl"}},
  {...args,stock:{...stock,url:"https://www.nasdaq.com.evil.example/market-activity/stocks/aapl"}},
  {...args,stock:{...stock,as_of:"2026-11-31T16:00:00Z"}},
  {...args,fx:{...fx,spot_sell:32}},
  {...args,fx:{...fx,url:"https://rate.bot.com.tw/xrt/?next=https://example.com"}}
 ])assert.equal(validateUsValuation(bad).ok,false);
 assert.ok(validateUsValuation({...args,stock:{...stock,url:"https://www.nasdaq.com/market-activity/stocks/aapl/historical"}}).ok);
 assert.ok(validateUsValuation({...args,stock:{...stock,url:"https://www.nasdaq.com/market-activity/stocks/aapl/real-time?time=1"}}).ok);
});
test("verified command submits public evidence; the database calculates the total and exact scoped readback is required",async()=>{
 const db=fake();const res=await executeUsValuation({db,owner,now:()=>now},args);
 assert.equal(res.read_back_verified,true);assert.equal(res.valuation.market_value_twd,33000);
 assert.equal(res.ledger_changed,false);assert.equal(res.holding_changed,false);
 const written=db.calls.find(c=>c[0]==="lizhi_finance_save_us_valuation")[1];
 assert.equal(written.p_fx_buy,32.9);assert.equal(written.p_fx_sell,33.1);
 assert.equal(written.p_stock_url,stock.url);assert.equal(written.p_fx_url,fx.url);assert.equal(written.p_owner,owner);
 assert.ok(db.calls.some(c=>c[0]==="holding_version"&&c[1]===2));
});
test("absent or stale market evidence is never written",async()=>{
 for(const bad of [{...args,fx:null},{...args,fx:{...fx,as_of:"2026-11-30T00:00:00Z"}},{...args,stock:{...stock,as_of:"2026-12-08T16:00:00Z"}}]){
  const db=fake();await assert.rejects(()=>executeUsValuation({db,owner,now:()=>now},bad),/VALUATION_(INVALID_ARGS|FX_UNAVAILABLE|STOCK_UNAVAILABLE)/);assert.deepEqual(db.calls,[]);
 }
});
test("a readback mismatch never returns success",async()=>{
 await assert.rejects(()=>executeUsValuation({db:fake({readback:{...row,market_value_twd:33001}}),owner,now:()=>now},args),/VALUATION_READBACK_UNCONFIRMED/);
});
test("valuation tool is separately gated and requires active verified owner",async()=>{
 const db=fake(),base={db,token,ownerUid:owner,holdingsToolsEnabled:true,verifyHoldingsOwner:async()=>true};
 const read=async(method,options,name,args)=>(await(await handleFinanceSiteRequest(req(method,name,args),{...base,...options})).json()).result;
 assert.ok(!(await read("tools/list",{})).tools.some(t=>t.name===name));
 assert.ok(!(await read("tools/list",{valuationWritesEnabled:true})).tools.some(t=>t.name===name));
 assert.equal((await read("tools/call",{},name,args)).content[0].text,"VALUATION_RETIRED_USE_HOLDINGS");
 assert.equal((await read("tools/call",{valuationWritesEnabled:true,verifyHoldingsOwner:async()=>false},name,args)).content[0].text,"VALUATION_RETIRED_USE_HOLDINGS");
 assert.equal(db.calls.length,0);
});
test("holding page uses matching saved reference, not against a later changed holding",async()=>{
 const {createRequire}=await import("node:module"),require=createRequire(import.meta.url),Ui=require("../finance/holdings/holdings-ui.js");
 let h={id:"h1",code:"US:AAPL",name:"Apple",shares:10,version:2,avgCost:70};
 const store={scope:async()=>owner,list:async()=>[h],unclaimed:async()=>[],conflicts:async()=>[],
  getMeta:async(_k,f)=>f,setMeta:async()=>{}};
 const q={code:"US:AAPL",currency:"USD",price:100,quotedAt:iso,fx:null};
 const cloud={sync:async()=>({state:"ok",at:iso}),readUsValuations:async()=>({h1:{...q,version:2,savedAt:iso,
   fx:{pair:"USD/TWD",rate:33,at:iso,source:"bank-of-taiwan",url:fx.url}}})};
 const ui=Ui.create({store,cloud,now:()=>new Date(now),quotes:{fetchQuotes:async()=>({quotes:{},failed:["US:AAPL"],fetchedAt:iso})}});
 await ui.load();await new Promise(setImmediate);
 assert.equal(ui.assetValuation().marketValue,33000);assert.match(ui.render(),/指令已存估值/);assert.match(ui.render(),/bank-of-taiwan/);
 h={...h,shares:11,dirty:true};await ui.action("cloud-sync");
 assert.equal(ui.assetValuation().pricedCount,0);assert.doesNotMatch(ui.render(),/指令已存估值/);
});
