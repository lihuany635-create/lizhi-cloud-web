import test from 'node:test';
import assert from 'node:assert/strict';
import {handleMcp} from '../finance/sites/holdings-p3-candidate/worker.mjs';
import {FINANCE_CANDIDATE_20} from '../finance/sites/holdings-candidate-tools.mjs';
const env={SITE_FINANCE_OWNER_EMAIL:'owner@example.com',LIZHI_FINANCE_SITE_MCP_TOKEN:'a'.repeat(64)};
const owner={'oai-authenticated-user-id':'trusted-owner','oai-authenticated-user-email':'owner@example.com'};
const request=(method,name,args={},headers=owner)=>new Request('https://original.invalid/mcp',{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method,params:{name,arguments:args}})});
test('HWORKER-01 original Worker candidate exposes all 20 exact schemas',async()=>{
 const r=await handleMcp(request('tools/list'),{});assert.deepEqual((await r.json()).result.tools,FINANCE_CANDIDATE_20);
});
const data=[['finance_holdings',{}],['finance_stock_quotes',{codes:['2330']}],
 ['finance_holding_create',{request_id:'11111111-1111-4111-8111-111111111111',code:'2330',shares:100,avg_cost:600,tax_category:'auto'}],
 ['finance_holding_update',{request_id:'11111111-1111-4111-8111-111111111111',holding_id:'holding-1',expected_version:1,fields:{shares:200}}],
 ['finance_holding_delete',{request_id:'11111111-1111-4111-8111-111111111111',holding_id:'holding-1',expected_version:1}]];
test('HWORKER-02 all five additions verify Sites principal and relay one original frame',async()=>{
 for(const [name,args] of data){let n=0;
 const r=await handleMcp(request('tools/call',name,args),env,async(url,o)=>{
 n++;assert.ok(url.startsWith('https://'));assert.equal(o.redirect,'manual');assert.equal(o.method,'POST');assert.deepEqual(JSON.parse(new TextDecoder().decode(o.body)).params.arguments,args);
 return Response.json({jsonrpc:'2.0',id:1,result:{content:[{type:'text',text:'mock only'}]}});
 });assert.ok(!(await r.json()).result.isError);assert.equal(n,1);
 }
});
test('HWORKER-03 missing/forged/foreign principals, browser Origin and unknown fields cannot relay',async()=>{
 for(const [name,args] of data){let n=0;const f=async()=>{n++;throw Error()};
 for(const headers of [{},{'oai-authenticated-user-email':'owner@example.com'},{...owner,'oai-authenticated-user-email':'other@example.com'},{...owner,origin:'https://evil.invalid'}])assert.equal((await(await handleMcp(request('tools/call',name,args,headers),env,f)).json()).result.isError,true);
 assert.equal((await(await handleMcp(request('tools/call',name,{...args,user_id:'injected'}),env,f)).json()).result.isError,true);
 assert.equal(n,0);
 }
});
