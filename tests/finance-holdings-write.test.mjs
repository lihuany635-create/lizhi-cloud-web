import test from "node:test";
import assert from "node:assert/strict";
import {validateFinanceHoldingWrite as validate,FINANCE_HOLDING_WRITE_TOOLS} from "../supabase/functions/lizhi-finance-site-mcp/finance-holdings-write-contract.mjs";
import {executeFinanceHoldingWrite as execute} from "../supabase/functions/lizhi-finance-site-mcp/finance-holdings-write-edge.mjs";
import {handleFinanceSiteRequest} from "../supabase/functions/lizhi-finance-site-mcp/edge-core.mjs";
import {FINANCE_CANDIDATE_20,ORIGINAL_FINANCE_15,appendHoldingsCandidateTools} from "../finance/sites/holdings-candidate-tools.mjs";
import {handleFinanceSiteMcp} from "../finance/sites/site-worker-adapter.mjs";
import {createRequire} from "node:module";
const OWNER="11111111-1111-4111-8111-111111111111",REQUEST="33333333-3333-4333-8333-333333333333",TOKEN="a".repeat(64);
const input={request_id:REQUEST,code:"00679b",shares:1000,avg_cost:90.1234,tax_category:"exempt"};
const row={id:"holding-1",code:"00679B",name:"",shares:1000,avg_cost:90.1234,tax_category:"exempt",version:1,created_at:"2026-12-07T00:00:00Z",updated_at:"2026-12-07T00:00:00Z",deleted_at:null};
function db({error=null,readError=null,readRow=row,status="applied",rpcThrows=false,readThrows=false,receiptPatch={}}={}){
 const calls=[];return {calls,async rpc(name,args){calls.push({rpc:name,args});if(rpcThrows)throw Error("private dependency");return {data:{status,request_id:REQUEST,action:"create",holding:row,...receiptPatch},error};},
 from(table){const filters=[];const q={select(fields){calls.push({table,fields,filters});return q},eq(k,v){filters.push([k,v]);return q},async maybeSingle(){if(readThrows)throw Error();return {data:readRow,error:readError}}};return q;}};
}
const request=(method="tools/list",name,arguments_={},headers={Authorization:"Bearer "+TOKEN})=>new Request("https://site.invalid/mcp",{method:"POST",headers,body:JSON.stringify({jsonrpc:"2.0",id:7,method,params:{name,arguments:arguments_}})});
const opts=d=>({db:d,ownerUid:OWNER,token:TOKEN,goalToolsEnabled:true,holdingsToolsEnabled:true,holdingsWritesEnabled:true,verifyHoldingsOwner:async()=>true});
test("HWRITE-01 15/17/20 tools preserve the original 15 schemas exactly",async()=>{
 for(const [read,write,count] of [[false,false,15],[true,false,17],[true,true,20],[false,true,15]]){
 const v=await(await handleFinanceSiteRequest(request(),{...opts(db()),holdingsToolsEnabled:read,holdingsWritesEnabled:write})).json();
 assert.equal(v.result.tools.length,count);assert.deepEqual(v.result.tools.slice(0,15),ORIGINAL_FINANCE_15);
 }
 assert.deepEqual(appendHoldingsCandidateTools(ORIGINAL_FINANCE_15),FINANCE_CANDIDATE_20);
 assert.deepEqual(appendHoldingsCandidateTools(FINANCE_CANDIDATE_20.slice(0,17)),FINANCE_CANDIDATE_20);
 assert.throws(()=>appendHoldingsCandidateTools([...ORIGINAL_FINANCE_15].reverse()),/MISMATCH/);
 assert.equal(new Set(FINANCE_CANDIDATE_20.map(t=>t.name)).size,20);
});
test("HWRITE-02 schemas omit identity, notes and per-action confirmation; create normalizes",()=>{
 assert.equal(FINANCE_HOLDING_WRITE_TOOLS.length,3);
 for(const t of FINANCE_HOLDING_WRITE_TOOLS){assert.equal(t.inputSchema.additionalProperties,false);assert.doesNotMatch(JSON.stringify(t.inputSchema),/owner_id|user_id|note|passkey|confirmed/);}
 const v=validate("finance_holding_create",input);assert.equal(v.ok,true);assert.deepEqual(v.args.fields,{name:"",code:"00679B",shares:1000,avg_cost:90.1234,tax_category:"exempt"});
});
test("HWRITE-03 no identity injection, unsafe amount, note, bad precision or wrong type",()=>{
 for(const patch of [{owner_id:OWNER},{user_id:OWNER},{note:"private"},{shares:0},{shares:1.1},{shares:1e9+1},{shares:"1"},{avg_cost:0},{avg_cost:Infinity},{avg_cost:1.00001},{tax_category:"invalid"},{name:"a".repeat(41)},{request_id:"bad"},{code:"SQL"}])
  assert.equal(validate("finance_holding_create",{...input,...patch}).ok,false,JSON.stringify(patch));
});
test("HWRITE-04 update/delete require exact ID, CAS and a nonempty patch",()=>{
 const base={request_id:REQUEST,holding_id:"holding-1",expected_version:1};
 assert.equal(validate("finance_holding_update",{...base,fields:{shares:20}}).ok,true);
 assert.equal(validate("finance_holding_delete",base).ok,true);
 for(const a of [{...base,expected_version:0},{...base,expected_version:2**53},{...base,holding_id:""},{...base,owner_id:OWNER}])assert.equal(validate("finance_holding_delete",a).ok,false);
 for(const fields of [{},{deleted_at:null},{version:9},{note:"no"},null])assert.equal(validate("finance_holding_update",{...base,fields}).ok,false);
 assert.equal(validate("finance_holding_delete",{...base,fields:{}}).ok,false);
});
test("HWRITE-05 one RPC with fixed owner plus explicit owner-scoped SELECT; receipt excludes private fields",async()=>{
 const d=db({readRow:{...row,note:"local only",user_id:OWNER}});
 const r=await execute({db:d,owner:OWNER},"finance_holding_create",validate("finance_holding_create",input).args);
 assert.equal(d.calls.length,2);assert.equal(d.calls[0].args.p_owner,OWNER);assert.equal(d.calls[0].rpc,"lizhi_finance_holding_write");
 assert.deepEqual(d.calls[1].filters,[["user_id",OWNER],["id",row.id]]);
 assert.equal(r.read_back_verified,true);assert.equal(r.ledger_changed,false);assert.doesNotMatch(JSON.stringify(r),/user_id|local only/);
});
test("HWRITE-06 stale/CAS/dedup/owner errors are distinct and never succeed",async()=>{
 for(const code of ["HOLDINGS_VERSION_CONFLICT","HOLDINGS_REQUEST_CONFLICT","HOLDINGS_NOT_FOUND","HOLDINGS_DELETED"]){
 const d=db({error:{message:code}});await assert.rejects(()=>execute({db:d,owner:OWNER},"finance_holding_create",validate("finance_holding_create",input).args),e=>e.code===code);assert.equal(d.calls.length,1);
 }
});
test("HWRITE-07 network uncertainty is not retried; failed readback is not success",async()=>{
 for(const [config,expected,count] of [[{rpcThrows:true},"HOLDINGS_RESULT_UNCERTAIN",1],[{readError:{code:"down"}},"HOLDINGS_READBACK_FAILED",2],[{readThrows:true},"HOLDINGS_READBACK_FAILED",2],[{readRow:null},"HOLDINGS_READBACK_FAILED",2],[{receiptPatch:{holding:{...row,id:"wrong"},action:"delete"}},"HOLDINGS_INVALID_RECEIPT",1]]){
 const d=db(config);await assert.rejects(()=>execute({db:d,owner:OWNER},"finance_holding_create",validate("finance_holding_create",input).args),e=>e.code===expected);assert.equal(d.calls.length,count);
 }
});
test("HWRITE-08 replay returns immutable receipt and separately reads the newer current row",async()=>{
 const r=await execute({db:db({status:"already_applied",readRow:{...row,version:2,shares:2000}}),owner:OWNER},"finance_holding_create",validate("finance_holding_create",input).args);
 assert.equal(r.status,"already_applied");assert.equal(r.holding.version,1);assert.equal(r.current_holding.version,2);
});
test("HWRITE-09 write flag off, missing/revoked owner and wrong bearer never reach RPC",async()=>{
 for(const patch of [{holdingsWritesEnabled:false},{verifyHoldingsOwner:null},{verifyHoldingsOwner:async()=>false},{verifyHoldingsOwner:async()=>{throw Error()}},{token:"b".repeat(64)}]){
 const d=db();const res=await handleFinanceSiteRequest(request("tools/call","finance_holding_create",input),{...opts(d),...patch});
 if(res.status===200)assert.equal((await res.json()).result.isError,true);else assert.equal(res.status,401);
 assert.equal(d.calls.length,0);
 }
});
test("HWRITE-10 all three write tools use the live owner check on every invocation",async()=>{
 let checks=0;
 for(const name of FINANCE_HOLDING_WRITE_TOOLS.map(t=>t.name)){
 const d=db();await handleFinanceSiteRequest(request("tools/call",name,{}),{...opts(d),verifyHoldingsOwner:async()=>{checks++;return true}});assert.equal(d.calls.length,0);
 }assert.equal(checks,3);
});
test("HWRITE-11 Site adapter preserves real owner verification, rejects browser Origin and one manual-redirect POST",async()=>{
 const env={SITE_FINANCE_OWNER_EMAIL:"owner@example.com",LIZHI_FINANCE_SITE_MCP_TOKEN:TOKEN};
 for(const name of FINANCE_HOLDING_WRITE_TOOLS.map(t=>t.name)){
 let calls=0;
 const opts={verifyOwner:async()=>"owner@example.com",fetchImpl:async(u,o)=>{calls++;assert.equal(o.redirect,"manual");assert.equal(o.method,"POST");assert.ok(u.startsWith("https://"));return Response.json({jsonrpc:"2.0",id:7,result:{}})}};
 await handleFinanceSiteMcp(request("tools/call",name,{}),env,opts);assert.equal(calls,1);
 for(const verifyOwner of [async()=>null,async()=>"other@example.com"]){const r=await handleFinanceSiteMcp(request("tools/call",name,{}),env,{...opts,verifyOwner});assert.equal(r.status,403);}
 const r=await handleFinanceSiteMcp(request("tools/call",name,{}, {Origin:"https://evil.invalid"}),env,opts);assert.equal(r.status,403);assert.equal(calls,1);
 }
});
test("HWRITE-12 visible holdings poll cloud even off market, pause during edits and stop when inactive",async()=>{
 const require=createRequire(import.meta.url),Ui=require("../finance/holdings/holdings-ui.js"),Store=require("../finance/holdings/holdings-store.js");
 const saved={setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval,document:globalThis.document};
 const intervals=[],cleared=[];let calls=0;
 globalThis.setInterval=(fn,ms)=>{const x={fn,ms};intervals.push(x);return x};globalThis.clearInterval=x=>{if(x)cleared.push(x)};globalThis.document={hidden:false};
 try{
 const ui=Ui.create({store:Store.create({backend:Store.memoryBackend(),owner:async()=>OWNER}),quotes:{fetchQuotes:async()=>({quotes:{}})},cloud:{sync:async()=>{calls++;return {state:"ok",at:"2026-12-07T00:00:00Z"}}},now:()=>new Date("2026-12-07T22:00:00+08:00")});
 await ui.load();await new Promise(setImmediate);ui.setActive(true);await new Promise(setImmediate);
 const poll=intervals.find(x=>x.fn.constructor.name==="AsyncFunction");assert.equal(poll.ms,60000);
 const n=calls;await poll.fn();assert.equal(calls,n+1);
 ui.state().edit={id:"draft"};await poll.fn();assert.equal(calls,n+1);ui.state().edit=null;
 globalThis.document.hidden=true;await poll.fn();assert.equal(calls,n+1);
 ui.setActive(false);assert.ok(cleared.includes(poll));
 }finally{Object.assign(globalThis,saved);}
});

test('HWRITE-DECIMAL canonical decimal validation accepts legal amounts without binary multipleOf',async()=>{
 const {hasDecimalPlaces}=await import('../supabase/functions/lizhi-finance-site-mcp/finance-holdings-write-contract.mjs');
 const Domain=(await import('node:module')).createRequire(import.meta.url)('../finance/holdings/holdings-domain.js');
 assert.equal(Number.isInteger(147.2/0.0001),false,'reproduce the client floating multipleOf failure');
 const fee={broker:'Isolated decimal test',rate:0.001425,perShare:1e-8,minimum:0,flat:0.1,regulatoryRate:3e-8};
 for(const [value,places,expected]of [[147.2,4,true],[0.1,4,true],[11.57,4,true],[147.2001,4,true],[147.20001,4,false],[147.20000000000002,4,false],[0.1+0.2,4,false],[1e-6,6,true],[0.125001,6,true],[1e-7,6,false],[1e-8,8,true],[1e-9,8,false],[NaN,4,false],[Infinity,4,false],['147.2',4,false],[null,4,false]]){
  assert.equal(hasDecimalPlaces(value,places),expected,String(value));assert.equal(Domain.hasDecimalPlaces(value,places),expected,String(value));
 }
 for(const shares of [19,0.1,0.125001,1e-6]){
  const original={request_id:REQUEST,code:'SPCX',shares,avg_cost:147.2,tax_category:'auto',fee_schedule:fee};
  const created=validate('finance_holding_create',original);assert.equal(created.ok,true);assert.equal(created.args.fields.avg_cost,147.2);assert.equal(created.args.fields.shares,shares);assert.deepEqual(created.args.fields.fee_schedule,fee);
  const updated=validate('finance_holding_update',{request_id:REQUEST,holding_id:'isolated-only',expected_version:1,fields:{shares,avg_cost:147.2,fee_schedule:fee}});assert.equal(updated.ok,true);assert.equal(updated.args.fields.avg_cost,147.2);
  const browser=Domain.validateHolding({code:'SPCX',shares,avgCost:147.2,feeSchedule:fee});assert.equal(browser.shares,shares);assert.equal(browser.avgCost,147.2);
 }
 for(const name of ['finance_holding_create','finance_holding_update'])assert.doesNotMatch(JSON.stringify(FINANCE_HOLDING_WRITE_TOOLS.find(t=>t.name===name).inputSchema),/multipleOf/);
 const base={request_id:REQUEST,code:'SPCX',shares:19,avg_cost:147.2,tax_category:'auto'};
 for(const extra of [{avg_cost:147.20001},{shares:0.1234567},{shares:0},{shares:-1},{avg_cost:0},{avg_cost:Infinity},{owner_id:OWNER},{user_id:OWNER},{note:'not allowed'}])assert.equal(validate('finance_holding_create',{...base,...extra}).ok,false);
 for(const key of ['rate','perShare','minimum','flat','regulatoryRate']){
  assert.equal(validate('finance_holding_create',{...base,fee_schedule:{...fee,[key]:1e-9}}).ok,false,key);
  assert.equal(validate('finance_holding_update',{request_id:REQUEST,holding_id:'isolated-only',expected_version:1,fields:{fee_schedule:{...fee,[key]:1e-9}}}).ok,false,key);
  assert.throws(()=>Domain.normalizeUsFees({...fee,[key]:1e-9}));
 }
 assert.equal(validate('finance_holding_create',{...base,code:'2330',shares:0.1}).ok,false,'TW still requires whole shares');
 assert.equal(validate('finance_holding_update',{request_id:REQUEST,holding_id:'isolated-only',expected_version:0,fields:{avg_cost:147.2}}).ok,false,'CAS is mandatory');
});
