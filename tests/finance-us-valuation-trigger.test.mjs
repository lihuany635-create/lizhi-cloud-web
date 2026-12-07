import test from "node:test";
import assert from "node:assert/strict";
import {US_VALUATION_TOOL,validateUsValuation} from "../supabase/functions/lizhi-finance-site-mcp/finance-us-valuation-contract.mjs";
import {US_VALUATION_TOOL as SiteTool} from "../finance/sites/holdings-p3-candidate/worker.mjs";
import {executeUsValuation} from "../supabase/functions/lizhi-finance-site-mcp/finance-us-valuation-edge.mjs";
import {handleFinanceSiteRequest} from "../supabase/functions/lizhi-finance-site-mcp/edge-core.mjs";
const owner="11111111-1111-4111-8111-111111111111",args={holding_id:"h1",expected_version:2};
const name=US_VALUATION_TOOL.name,token="a".repeat(64);
const now=Date.parse("2026-12-07T16:00:00Z"),iso=new Date(now).toISOString();
const fx={pair:"USD/TWD",rate:33,at:iso,source:"twelve-data"};
const quote={code:"US:AAPL",source:"twelve-data",currency:"USD",price:100,quotedAt:iso,fx};
const row={holding_id:"h1",holding_version:2,code:"US:AAPL",shares:10,price_usd:100,usd_twd:33,stock_as_of:iso,fx_as_of:iso,provider:"twelve-data",saved_at:iso,market_value_twd:33000};
function fake({receipt=row,readback=row}={}){
 const calls=[];
 return {calls,from(table){
  const q={select(){return q;},eq(k,v){calls.push([k,v]);return q;},is(){return q;},
   maybeSingle:async()=>({data:table==="lizhi_finance_holdings"?{id:"h1",code:"US:AAPL",version:2}:readback})};
  return q;
 },rpc:async(n,v)=>{calls.push([n,v]);return {data:receipt};}};
}
const provider=q=>async codes=>{assert.deepEqual(codes,["US:AAPL"]);return {quotes:{"US:AAPL":q}};};
const req=(method,name,args)=>new Request("https://edge.invalid",{method:"POST",headers:{authorization:"Bearer "+token},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params:{name,arguments:args}})});
test("candidate schemas agree; no model-supplied FX, price or owner accepted",()=>{
 assert.deepEqual(US_VALUATION_TOOL,SiteTool);
 assert.equal(validateUsValuation(args).ok,true);
 for(const k of ["usd_twd","price_usd","owner_id","amount","shares"])assert.equal(validateUsValuation({...args,[k]:33}).ok,false);
});
test("verified action saves only authoritative quote and FX, scoped readback and exact lot version",async()=>{
 const db=fake();
 const res=await executeUsValuation({db,owner,fetchMarket:provider(quote),now:()=>now},args);
 assert.equal(res.read_back_verified,true);assert.equal(res.valuation.market_value_twd,33000);
 assert.equal(res.ledger_changed,false);assert.equal(res.holding_changed,false);
 const written=db.calls.find(c=>c[0]==="lizhi_finance_save_us_valuation")[1];
 assert.equal(written.p_rate,33);assert.equal(written.p_owner,owner);
 assert.deepEqual(Object.keys(written).sort(),["p_code","p_expected_version","p_fx_at","p_holding_id","p_owner","p_price","p_rate","p_stock_at"]);
});
test("unavailable, stale, or mismatched market data is never written",async()=>{
 for(const patch of [{code:"US:MSFT"},{fx:null},{fx:{...fx,pair:"TWD/USD"}},{fx:{...fx,at:"2026-11-30T00:00:00Z"}}]){
  const db=fake();await assert.rejects(()=>executeUsValuation({db,owner,fetchMarket:provider({...quote,...patch}),now:()=>now},args),/VALUATION_(FX|STOCK)_UNAVAILABLE/);
  assert.ok(!db.calls.some(c=>c[0]==="lizhi_finance_save_us_valuation"));
 }
});
test("a readback mismatch never returns success",async()=>{
 await assert.rejects(()=>executeUsValuation({db:fake({readback:{...row,market_value_twd:33001}}),owner,fetchMarket:provider(quote),now:()=>now},args),/VALUATION_READBACK_UNCONFIRMED/);
});
test("valuation tool is gated by its own flags and active owner upstream",async()=>{
 const db=fake(),base={db,token,ownerUid:owner,holdingsToolsEnabled:true,verifyHoldingsOwner:async()=>true};
 const read=async(method,options,name,args)=>(await(await handleFinanceSiteRequest(req(method,name,args),{...base,...options})).json()).result;
 assert.ok(!(await read("tools/list",{})).tools.some(t=>t.name===name));
 assert.ok((await read("tools/list",{valuationWritesEnabled:true})).tools.some(t=>t.name===name));
 assert.equal((await read("tools/call",{},name,args)).content[0].text,"VALUATION_WRITES_DISABLED");
 assert.equal((await read("tools/call",{valuationWritesEnabled:true,verifyHoldingsOwner:async()=>false},name,args)).content[0].text,"HOLDINGS_OWNER_NOT_AUTHORIZED");
 assert.equal(db.calls.length,0);
});
test("holdings page shows read-back snapshot and does not apply it to a changed position",async()=>{
 const {createRequire}=await import("node:module"),require=createRequire(import.meta.url);
 const Ui=require("../finance/holdings/holdings-ui.js");
 let h={id:"h1",code:"US:AAPL",name:"Apple",shares:10,version:2,avgCost:70};
 const store={scope:async()=>owner,list:async()=>[h],unclaimed:async()=>[],conflicts:async()=>[],
  getMeta:async(_k,f)=>f,setMeta:async()=>{}};
 const cloud={sync:async()=>({state:"ok",at:iso}),readUsValuations:async()=>({h1:{...quote,version:2,savedAt:iso}})};
 const ui=Ui.create({store,cloud,now:()=>new Date(now),quotes:{fetchQuotes:async()=>({quotes:{"US:AAPL":{...quote,fx:null}},failed:[],fetchedAt:iso})}});
 await ui.load();await new Promise(setImmediate);
 assert.equal(ui.assetValuation().marketValue,33000);
 assert.match(ui.render(),/指令已存估值/);
 h={...h,shares:11,dirty:true};
 await ui.action("cloud-sync");
 assert.equal(ui.assetValuation().pricedCount,0);
 assert.doesNotMatch(ui.render(),/指令已存估值/);
});
