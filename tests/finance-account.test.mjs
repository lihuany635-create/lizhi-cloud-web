import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {FINANCE_ACCOUNT_TOOLS,validateFinanceAccount as validate} from '../supabase/functions/lizhi-finance-site-mcp/finance-account-contract.mjs';
import {FINANCE_CANDIDATE_20} from '../finance/sites/holdings-candidate-tools.mjs';
import {handleFinanceSiteRequest} from '../supabase/functions/lizhi-finance-site-mcp/edge-core.mjs';
import {executeFinanceAccount} from '../supabase/functions/lizhi-finance-site-mcp/finance-account-edge.mjs';
import {handleMcp,US_VALUATION_TOOL} from '../finance/sites/accounts-us-release/worker.mjs';
const require=createRequire(import.meta.url),Domain=require('../finance/domain/finance-domain.js');
const uid='11111111-1111-4111-8111-111111111111',rid='22222222-2222-4222-8222-222222222222',token='a'.repeat(64);
const frame=(name,args={})=>({jsonrpc:'2.0',id:'test',method:'tools/call',params:{name,arguments:args}});
const req=f=>new Request('https://local.invalid/mcp',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(f)});
const base={db:{from(){}},token,ownerUid:uid,goalToolsEnabled:true,holdingsToolsEnabled:true,holdingsWritesEnabled:true,accountToolsEnabled:true};
test('27 schemas preserve all accounts and expose one additional valuation tool',async()=>{
 const f={jsonrpc:'2.0',id:1,method:'tools/list'};
 const backend=(await (await handleFinanceSiteRequest(req(f),{...base,valuationWritesEnabled:true})).json()).result.tools;
 const site=(await (await handleMcp(req(f),{})).json()).result.tools;
 assert.equal(backend.length,27);assert.deepEqual(backend.slice(0,15),FINANCE_CANDIDATE_20.slice(0,15));assert.deepEqual(backend.slice(0,20).map(t=>t.name),FINANCE_CANDIDATE_20.map(t=>t.name));assert.deepEqual(backend.slice(20,26),FINANCE_ACCOUNT_TOOLS);assert.deepEqual(backend[26],US_VALUATION_TOOL);assert.deepEqual(site,backend);
});
test('six strict contracts reject authority injection, balance overwrite, wrong CAS and unsafe numbers',()=>{
 const create={request_id:rid,name:'Test',type:'bank',initialBalance:100,currency:'TWD',includeInAssets:true};
 assert.equal(validate('finance_account_create',create).ok,true);
 for(const extra of [{owner_id:uid},{user_id:uid},{id:uid},{balance:99},{initialBalance:-1},{initialBalance:1.1},{currency:'twd'},{request_id:'bad'},{includeInAssets:'true'},{name:''}])assert.equal(validate('finance_account_create',{...create,...extra}).ok,false);
 const update={request_id:rid,account_id:'acct-id',expected_version:1,fields:{includeInAssets:false}};
 assert.equal(validate('finance_account_update',update).ok,true);
 for(const fields of [{},{initialBalance:200},{balance:200},{currency:'USD'},{deletedAt:null},{archived:true},{owner_id:uid},{name:null}])assert.equal(validate('finance_account_update',{...update,fields}).ok,false);
 for(const v of [null,0,-1,1.1,Number.MAX_SAFE_INTEGER,'1'])assert.equal(validate('finance_account_delete',{...update,fields:undefined,expected_version:v}).ok,false);
 assert.equal(validate('finance_account_list',{state:'all'}).ok,true);assert.equal(validate('finance_account_list',{state:'unknown'}).ok,false);
});
test('account gate fails closed without active owner, with disabled writes or browser Origin',async()=>{
 const code=async(options,r=req(frame('finance_account_create')))=>{const out=await handleFinanceSiteRequest(r,{...base,...options});return (await out.json()).result?.content?.[0]?.text||out.status};
 assert.equal(await code({}),'ACCOUNTS_OWNER_NOT_AUTHORIZED');
 assert.equal(await code({verifyAccountsOwner:async()=>false,accountWritesEnabled:true}),'ACCOUNTS_OWNER_NOT_AUTHORIZED');
 assert.equal(await code({verifyAccountsOwner:async()=>{throw Error('private detail')}}),'ACCOUNTS_OWNER_NOT_AUTHORIZED');
 assert.equal(await code({verifyAccountsOwner:async()=>true}),'ACCOUNTS_WRITES_DISABLED');
 const r=req(frame('finance_account_list'));r.headers.set('origin','https://evil.invalid');assert.equal(await code({},r),403);
});
test('readback failure and uncertain transport never claim a successful account write or retry',async()=>{
 const args=validate('finance_account_delete',{request_id:rid,account_id:'x',expected_version:1}).args;let calls=0;
 const db={rpc:async()=>{calls++;throw Error('sensitive raw backend error')}};
 await assert.rejects(()=>executeFinanceAccount({db,owner:uid},'finance_account_delete',args),e=>e.code==='ACCOUNTS_RESULT_UNCERTAIN');assert.equal(calls,1);
 db.rpc=async name=>{calls++;return name.endsWith('_write')?{data:{request_id:rid,action:'delete',status:'applied',account:{id:'x',version:2}}}:{error:{message:'private detail'}}};
 await assert.rejects(()=>executeFinanceAccount({db,owner:uid},'finance_account_delete',args),e=>e.code==='ACCOUNTS_READBACK_FAILED');assert.equal(calls,3);
});
test('asset overview separates currencies, excludes deleted/opt-out, adds priced holdings once, never guesses duplicates',()=>{
 const accounts=[{id:'cash',initialBalance:100,currency:'TWD'},{id:'manual',name:'ETF',initialBalance:210999,currency:'TWD',includeInAssets:false},{id:'gone',initialBalance:500,deletedAt:'now'},{id:'usd',initialBalance:20,currency:'USD'}];
 const tx=[{type:'income',accountId:'cash',amount:10},{type:'expense',accountId:'cash',amount:7,deletedAt:'now'}];
 assert.deepEqual(Domain.calculateAssetBreakdown(accounts,tx,{marketValue:200000,partial:false}),{accountsByCurrency:{TWD:110,USD:20},holdingsTwd:200000,totalTwd:200110,partial:false,foreignCurrencies:['USD']});
 const included=structuredClone(accounts);included[1].includeInAssets=true;assert.equal(Domain.calculateAssetBreakdown(included,tx,{marketValue:200000}).totalTwd,411109);
});

test('readback rejects absent or malformed versions instead of claiming success',async()=>{
 const args=validate('finance_account_delete',{request_id:rid,account_id:'x',expected_version:1}).args;
 for(const version of [undefined,null,0,NaN,'2']){
  const db={rpc:async name=>name.endsWith('_write')?{data:{request_id:rid,action:'delete',status:'applied',account:{id:'x',version:2}}}:{data:[{id:'x',version,state:'deleted',balance:0}]}};
  await assert.rejects(()=>executeFinanceAccount({db,owner:uid},'finance_account_delete',args),e=>e.code==='ACCOUNTS_READBACK_FAILED');
 }
});

test('identity change clears cached ledger and private input before another owner can render it',async()=>{
 const fs=await import('node:fs'),vm=await import('node:vm');const source=fs.readFileSync(new URL('../finance/pages/home.js',import.meta.url),'utf8');
 const start=source.indexOf('  function hideFinanceLedger(){'),end=source.indexOf('  let budgetOwnerListenerInstalled',start);
 const ui={accounts:[{name:'A private'}],cards:[{}],categories:[{}],transactions:[{amount:999}],edit:{},draft:{},aiDraftApplied:{},modal:{},importPreview:{},ai:{input:'private',result:{},validation:{},phase3:{},committed:{},dryRun:{}},ruleMemory:{rules:[{}]},notice:'private'};
 const ctx={ui};vm.runInNewContext('let financeIdentityEpoch=0;'+source.slice(start,end)+';hideFinanceLedger()',ctx);
 assert.equal(ui.financeHidden,true);assert.equal(ui.accounts.length,0);assert.equal(ui.transactions.length,0);assert.equal(ui.draft,null);assert.equal(ui.ai.input,'');assert.equal(ui.modal,null);
 assert.match(source,/if\(identityEpoch!==financeIdentityEpoch\)throw new Error\("FINANCE_IDENTITY_CHANGED"\)/);
});
