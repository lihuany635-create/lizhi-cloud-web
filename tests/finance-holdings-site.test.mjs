// P2c: holdings tools on the ORIGINAL private Site Edge (lizhi-finance-site-mcp).
// Original 15 tools must stay identical; the 2 holdings tools are read-only, flag-gated and owner-verified.
import test from "node:test";
import assert from "node:assert/strict";
import {handleFinanceSiteRequest} from "../supabase/functions/lizhi-finance-site-mcp/edge-core.mjs";
import {FINANCE_SITE_TOOLS,FINANCE_CLOUD_TOOLS} from "../supabase/functions/lizhi-finance-site-mcp/site-contract.mjs";
import {FINANCE_BUDGET_TOOLS} from "../supabase/functions/lizhi-finance-site-mcp/finance-budget-contract.mjs";
import {GOALS_CANDIDATE_MCP} from "../supabase/functions/lizhi-finance-site-mcp/finance-goals-p5-edge.mjs";
import {FINANCE_HOLDINGS_TOOLS,validateFinanceHoldingsTool} from "../supabase/functions/lizhi-finance-site-mcp/finance-holdings-site-contract.mjs";

const TOKEN="a".repeat(64),OWNER="84b34232-26ed-49c2-b160-e7fdbf80e8cf";
const ORIGINAL_15=["finance_status","finance_accounts","finance_cards","finance_month_summary","finance_recent_transactions",
  "finance_references","finance_create_transaction","finance_budget_summary","finance_budget_categories","finance_budget_set",
  ...GOALS_CANDIDATE_MCP.map(t=>t.name)];

function fakeDb({rows=[],settings=null}={}){
  const calls=[];
  return {calls,from(table){
    const q={table,filters:[],select(){return q;},eq(k,v){q.filters.push([k,v]);calls.push([table,"eq",k,v]);return q;},is(k,v){q.filters.push([k,v]);return q;},order(){return q;},
      limit(){if(table!=="lizhi_finance_holdings")throw new Error("unexpected table "+table);
        return Promise.resolve({data:rows.filter(r=>q.filters.every(([k,v])=>(r[k]??null)===v)),error:null});},
      maybeSingle(){return Promise.resolve({data:settings&&q.filters.every(([k,v])=>settings[k]===v)?settings:null,error:null});}};
    return q;
  },rpc(){throw new Error("holdings tools must not call RPC");}};
}
const frame=(method,params={})=>new Request("https://finance.invalid/mcp",{method:"POST",headers:{Authorization:"Bearer "+TOKEN},
  body:JSON.stringify({jsonrpc:"2.0",id:7,method,params})});
async function call(method,params,opts={}){
  const r=await handleFinanceSiteRequest(frame(method,params),{db:fakeDb(opts),token:TOKEN,ownerUid:OWNER,verifyBearer:(a,b)=>a===b,...opts});
  return (await r.json()).result;
}
const ROWS=[{user_id:OWNER,id:"a",code:"2330",name:"台積電",shares:1000,avg_cost:"600",tax_category:"auto",updated_at:"2026-12-07T01:00:00Z",deleted_at:null},
  {user_id:OWNER,id:"b",code:"0050",name:"",shares:2000,avg_cost:"90",tax_category:"exempt",updated_at:"2026-12-07T02:00:00Z",deleted_at:null},
  {user_id:OWNER,id:"x",code:"2317",name:"",shares:5,avg_cost:"100",tax_category:"auto",updated_at:"2026-12-07T02:00:00Z",deleted_at:"2026-12-07T03:00:00Z"},
  {user_id:"someone-else",id:"z",code:"2454",name:"",shares:5,avg_cost:"100",tax_category:"auto",updated_at:"t",deleted_at:null}];
const quotes=async codes=>({quotes:Object.fromEntries(codes.filter(c=>c!=="0050").map(c=>[c,{code:c,name:"",price:700,prevClose:690,priceSource:"last",market:"tse"}])),missing:[],failed:codes.includes("0050")?["0050"]:[],fetchedAt:"t"});
const ENABLED={holdingsToolsEnabled:true,verifyHoldingsOwner:async()=>true,fetchQuotesImpl:quotes,rows:ROWS};

test("HSITE-01 flag off: tools/list keeps exactly the original 15 tools, in order",async()=>{
  const names=(await call("tools/list",{},{goalToolsEnabled:true})).tools.map(t=>t.name);
  assert.deepEqual(names,ORIGINAL_15);assert.equal(names.length,15);
  const plain=(await call("tools/list",{})).tools.map(t=>t.name);
  assert.deepEqual(plain,[...FINANCE_SITE_TOOLS,...FINANCE_CLOUD_TOOLS,...FINANCE_BUDGET_TOOLS].map(t=>t.name));
});

test("HSITE-02 flag on: the 2 holdings tools are appended (17), original 15 unchanged byte-for-byte",async()=>{
  const off=(await call("tools/list",{},{goalToolsEnabled:true})).tools;
  const on=(await call("tools/list",{},{goalToolsEnabled:true,holdingsToolsEnabled:true})).tools;
  assert.equal(on.length,17);
  assert.deepEqual(on.slice(0,15),off);
  assert.deepEqual(on.slice(15).map(t=>t.name),["finance_holdings","finance_stock_quotes"]);
  for(const t of FINANCE_HOLDINGS_TOOLS){
    assert.equal(t.annotations.readOnlyHint,true);
    assert.equal(t.inputSchema.additionalProperties,false);
    assert.doesNotMatch(JSON.stringify(t.inputSchema),/owner|user_id|uid/i);
  }
});

test("HSITE-03 holdings calls fail closed: flag off, owner check missing/false/throwing",async()=>{
  const args={name:"finance_holdings",arguments:{}};
  const text=async opts=>{const r=await call("tools/call",args,{rows:ROWS,fetchQuotesImpl:quotes,...opts});assert.equal(r.isError,true);return r.content[0].text;};
  assert.equal(await text({}),"HOLDINGS_NOT_CONNECTED");
  assert.equal(await text({holdingsToolsEnabled:true}),"HOLDINGS_OWNER_AUTH_UNAVAILABLE");
  assert.equal(await text({holdingsToolsEnabled:true,verifyHoldingsOwner:async()=>false}),"HOLDINGS_OWNER_NOT_AUTHORIZED");
  assert.equal(await text({holdingsToolsEnabled:true,verifyHoldingsOwner:async()=>{throw new Error("x");}}),"HOLDINGS_OWNER_NOT_AUTHORIZED");
  assert.equal(await text({holdingsToolsEnabled:true,verifyHoldingsOwner:async()=>"yes"}),"HOLDINGS_OWNER_NOT_AUTHORIZED");
});

test("HSITE-04 finance_holdings returns only the configured owner's live rows with explicit partial coverage",async()=>{
  const db=fakeDb({rows:ROWS,settings:{user_id:OWNER,fee_discount:"0.6",min_fee:20,version:2}});
  const r=await handleFinanceSiteRequest(frame("tools/call",{name:"finance_holdings",arguments:{}}),{db,token:TOKEN,ownerUid:OWNER,verifyBearer:(a,b)=>a===b,...ENABLED});
  const s=(await r.json()).result.structuredContent;
  assert.deepEqual(s.holdings.map(h=>h.code).sort(),["0050","2330"]);
  assert.ok(db.calls.some(([t,op,k,v])=>t==="lizhi_finance_holdings"&&k==="user_id"&&v===OWNER));
  assert.ok(db.calls.some(([t,op,k,v])=>t==="lizhi_finance_holdings_settings"&&k==="user_id"&&v===OWNER));
  assert.equal(s.fees.source,"owner_settings");assert.equal(s.fees.fee_discount,0.6);
  assert.equal(s.quote_status,"partial");assert.equal(s.totals.partial_valuation,true);
  assert.equal(s.totals.market_value,700000,"0050 without a quote is excluded, not 0");
  assert.equal(s.holdings.find(h=>h.code==="0050").price,null);
  assert.equal(s.holdings.find(h=>h.code==="0050").tax_class,"exempt");
  assert.equal(s.read_only,true);assert.match(s.notice,/不構成投資建議/);
});

test("HSITE-05 finance_stock_quotes validates strictly",async()=>{
  for(const bad of [{},{codes:[]},{codes:["invalid?"]},{codes:["2330","2330"]},{codes:Array.from({length:11},(_,i)=>String(1101+i))},{codes:["2330"],owner:"x"},{codes:"2330"}])
    assert.equal(validateFinanceHoldingsTool("finance_stock_quotes",bad).ok,false,JSON.stringify(bad));
  assert.deepEqual(validateFinanceHoldingsTool("finance_stock_quotes",{codes:["00679b"]}),{ok:true,args:{codes:["00679B"]}});
  assert.equal(validateFinanceHoldingsTool("finance_holdings",{month:"2026-12"}).ok,false);
  const ok=await call("tools/call",{name:"finance_stock_quotes",arguments:{codes:["2330"]}},ENABLED);
  assert.equal(ok.isError,false);assert.equal(ok.structuredContent.quotes[0].price,700);
  const bad=await call("tools/call",{name:"finance_stock_quotes",arguments:{codes:["bad?"]}},ENABLED);
  assert.equal(bad.content[0].text,"HOLDINGS_INVALID_ARGS");
});

test("HSITE-06 upstream failures map to fixed codes (no internals leaked)",async()=>{
  const down=await call("tools/call",{name:"finance_stock_quotes",arguments:{codes:["2330"]}},{...ENABLED,fetchQuotesImpl:async()=>{throw new Error("socket hang up at 10.0.0.1");}});
  assert.equal(down.content[0].text,"HOLDINGS_QUOTES_UNAVAILABLE");
  const broken={...fakeDb(),from(){const q={select:()=>q,eq:()=>q,is:()=>q,order:()=>q,limit:async()=>({data:null,error:{message:"secret detail"}})};return q;}};
  const r=await handleFinanceSiteRequest(frame("tools/call",{name:"finance_holdings",arguments:{}}),{db:broken,token:TOKEN,ownerUid:OWNER,verifyBearer:(a,b)=>a===b,...ENABLED});
  assert.equal((await r.json()).result.content[0].text,"HOLDINGS_CLOUD_READ_FAILED");
});

test("HSITE-07 Site bearer is still required before any holdings logic",async()=>{
  const r=await handleFinanceSiteRequest(new Request("https://finance.invalid/mcp",{method:"POST",headers:{Authorization:"Bearer "+"b".repeat(64)},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"finance_holdings",arguments:{}}})}),
    {db:fakeDb(),token:TOKEN,ownerUid:OWNER,verifyBearer:(a,b)=>a===b,...ENABLED});
  assert.equal(r.status,401);
});
