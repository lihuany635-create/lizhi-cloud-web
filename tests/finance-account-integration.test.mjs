// Disposable real PostgreSQL. Never contacts Supabase or production credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {executeFinanceAccount} from '../supabase/functions/lizhi-finance-site-mcp/finance-account-edge.mjs';
import {validateFinanceAccount} from '../supabase/functions/lizhi-finance-site-mcp/finance-account-contract.mjs';
const require=createRequire(import.meta.url),Cloud=require('../finance/sync/finance-sync-store.js'),Sync=require('../finance/sync/finance-sync.js'),Domain=require('../finance/domain/finance-domain.js');
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
const root=new URL('../',import.meta.url),read=p=>fs.readFileSync(new URL(p,root),'utf8');
const expand=p=>read(p).split('\n').filter(l=>!l.startsWith('\\')).join('\n');
let n=1;const uuid=()=>`aaaaaaaa-aaaa-4aaa-8aaa-${String(n++).padStart(12,'0')}`;
function client(pg,owner=null){
 const run=fn=>pg.transaction(async tx=>{
  await tx.exec(owner?'set local role authenticated':'set local role service_role');
  if(owner){await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[owner]);await tx.exec("set local test.allowed='true'");await tx.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:owner,aud:'authenticated',session_id:A,aal:'aal1',exp:4000000000})]);}return fn(tx);
 });
 return {auth:{getSession:async()=>({data:{session:{user:{id:owner},access_token:'x.'+btoa(JSON.stringify({session_id:A}))+'.x'}}})},
 async rpc(name,a){const names={lizhi_finance_account_list:['p_owner','p_state'],lizhi_finance_account_write:['p_owner','p_request_id','p_action','p_account_id','p_expected_version','p_fields'],lizhi_finance_account_browser_write:['p_request_id','p_action','p_account_id','p_expected_version','p_fields','p_session_id']};assert.ok(names[name]);try{const keys=names[name],params=keys.map(k=>k==='p_fields'?JSON.stringify(a[k]):a[k]);const r=await run(t=>t.query(`select public.${name}(${keys.map((k,i)=>'$'+(i+1)+(k==='p_fields'?'::jsonb':'')).join(',')}) as value`,params));return {data:r.rows[0].value,error:null}}catch(e){return {data:null,error:{message:e.message,code:e.code}}}},
 from(table){assert.equal(table,'lizhi_finance_records');let cols='*',filters=[],single=false;const q={select(c){assert.match(c,/^[a-z_,]+$/);cols=c;return q},eq(k,v){assert.match(k,/^[a-z_]+$/);filters.push([k,v]);return q},maybeSingle(){single=true;return q},then(resolve,reject){return run(async t=>{const r=await t.query(`select ${cols} from public.${table}`+(filters.length?' where '+filters.map(([k],i)=>k+'=$'+(i+1)).join(' and '):''),filters.map(x=>x[1]));return {data:single?r.rows[0]:r.rows,error:null}}).catch(e=>({error:{code:e.code,message:e.message}})).then(resolve,reject)}};return q}
 };
}
test('ACCT real SQL lifecycle, browser two-device sync, durable receipts, authorization and ledger preservation',{skip:!process.env.ACCOUNTS_PGLITE_MODULE},async()=>{
 const {PGlite}=await import(process.env.ACCOUNTS_PGLITE_MODULE);const pg=new PGlite();
 try{
  await pg.exec(expand('finance/budget/verification/p1-isolated-fixture.sql'));
  await pg.exec('create role service_role nologin bypassrls; grant select on public.lizhi_finance_records to service_role;');
  await pg.exec(read('finance/goals/sql/p1-goals-candidate.sql'));await pg.exec(read('finance/goals/sql/p2-salary-sinking-candidate.sql'));
  await pg.exec("create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;");
  await pg.exec(read('supabase/migrations/20261026001000_lizhi_finance_cloud_transactions.sql'));
  await pg.exec("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',false);");
  await pg.exec(read('finance/accounts/sql/account-management-candidate.sql'));await pg.exec(read('finance/accounts/sql/account-management-candidate.sql'));
  const admin=client(pg),call=(action,args)=>{const v=validateFinanceAccount('finance_account_'+action,args);assert.equal(v.ok,true);return executeFinanceAccount({db:admin,owner:A},'finance_account_'+action,v.args)};
  const baseline=(await pg.query("select md5(string_agg(payload::text,'' order by id)) as digest from public.lizhi_finance_records where kind='transactions'")).rows[0].digest;
  const input={request_id:uuid(),name:'ISOLATED test only',type:'bank',bankName:'Test',initialBalance:1000,currency:'TWD',includeInAssets:true};
  // Original finance_create_transaction RPC remains usable after installing account guards.
  const legacyAccount=await call('create',{...input,request_id:uuid(),name:'Cloud RPC regression'});
  for(const data of [
    {type:'expense',amount:10,date:'2026-12-07',account_id:legacyAccount.account.id,category_id:'food'},
    {type:'income',amount:50,date:'2026-12-07',account_id:legacyAccount.account.id,category_id:'salary'},
    {type:'transfer',amount:20,date:'2026-12-07',from_account_id:legacyAccount.account.id,to_account_id:'cash'},
    {type:'credit_card_purchase',amount:15,date:'2026-12-07',credit_card_id:'cc',category_id:'food'},
    {type:'credit_card_payment',amount:15,date:'2026-12-07',from_account_id:legacyAccount.account.id,credit_card_id:'cc'}
  ]){
    // The original RPC input uses camelCase (same contract as the existing tool).
    const payload=Object.fromEntries(Object.entries(data).map(([k,v])=>[k.replace(/_([a-z])/g,(_,c)=>c.toUpperCase()),v]));
    const result=await pg.query("select public.lizhi_finance_cloud_create_transaction($1,$2,$3::jsonb) as value",[A,uuid(),JSON.stringify(payload)]);
    assert.equal(result.rows[0].value.status,'created');
  }
  const created=await call('create',input),id=created.account.id;assert.equal(created.account.version,1);assert.equal(created.account.balance,1000);assert.equal(created.read_back_verified,true);
  assert.equal((await call('create',input)).status,'already_applied');
  await assert.rejects(()=>call('create',{...input,name:'changed'}),e=>e.code==='ACCOUNTS_REQUEST_CONFLICT');
  const updated=await call('update',{request_id:uuid(),account_id:id,expected_version:1,fields:{name:'Renamed',includeInAssets:false}});assert.equal(updated.account.version,2);assert.equal(updated.account.include_in_assets,false);
  await assert.rejects(()=>call('archive',{request_id:uuid(),account_id:id,expected_version:1,archived:true}),e=>e.code==='ACCOUNTS_VERSION_CONFLICT');
  // Same read model from another owner cannot find or mutate this ID.
  const other=await executeFinanceAccount({db:admin,owner:B},'finance_account_list',{state:'all'});assert.ok(!other.accounts.some(a=>a.id===id));
  await assert.rejects(()=>executeFinanceAccount({db:admin,owner:B},'finance_account_delete',{request_id:uuid(),account_id:id,expected_version:2,fields:{}}),e=>e.code==='ACCOUNTS_NOT_FOUND');
  const archived=await call('archive',{request_id:uuid(),account_id:id,expected_version:2,archived:true});assert.equal(archived.account.state,'archived');
  // Direct SQL is deliberately used only in this disposable database to test guards.
  const tx=(tid,account)=>pg.query("insert into public.lizhi_finance_records(user_id,kind,id,payload) values($1,'transactions',$2,$3::jsonb)",[A,tid,JSON.stringify({type:'expense',amount:40,date:'2026-12-07',accountId:account,categoryId:'food'})]);
  await assert.rejects(()=>tx('reject-archived',id),/ACCOUNTS_INACTIVE_REFERENCE/);
  await call('archive',{request_id:uuid(),account_id:id,expected_version:3,archived:false});
  await tx('history',id);
  // Browser reads fresh MCP data and can write a CAS update through the same atomic journal.
  const device=()=>{const map=new Map(),conflicts=new Map();const storage={settings:{set:async(k,v)=>conflicts.set(k,v)},sync:{list:async k=>k==='accounts'?[...map.values()]:[],put:async(k,r)=>{if(k==='accounts')map.set(r.id,r)},referencesPresent:async()=>true}};const db=client(pg,A);const store={list:()=>Cloud.list({client:db}),upsert:e=>Cloud.upsert(e,{client:db})};return {map,conflicts,sync:Sync.create({storage,store})}};
  const d1=device(),d2=device();await d1.sync.sync({force:true});await d2.sync.sync({force:true});assert.equal(d1.map.get(id).version,4);
  d1.map.set(id,{...d1.map.get(id),name:'Browser changed',accountDirty:true,accountRequestId:uuid()});assert.equal((await d1.sync.sync({force:true})).ok,true);
  assert.equal((await call('list',{state:'all'})).accounts.find(a=>a.id===id).version,5);
  d2.map.set(id,{...d2.map.get(id),name:'stale offline edit',accountDirty:true,accountRequestId:uuid()});await d2.sync.sync({force:true});assert.equal(d2.map.get(id).name,'Browser changed');assert.ok(d2.conflicts.size);
  const deleted=await call('delete',{request_id:uuid(),account_id:id,expected_version:5});assert.equal(deleted.account.version,6);assert.equal(deleted.account.state,'deleted');assert.equal(deleted.account.include_in_assets,false);assert.equal(deleted.account.related.transactions,1);
  await d1.sync.sync({force:true});assert.ok(d1.map.get(id).deletedAt);
  // A stale old client cannot revive the tombstone, even with a forged future timestamp.
  await assert.rejects(()=>pg.exec(`set role authenticated; update public.lizhi_finance_records set deleted_at=null,payload=payload-'deletedAt' where id='${id}'; reset role;`));await pg.exec('reset role');
  await assert.rejects(()=>pg.query("delete from public.lizhi_finance_records where user_id=$1 and kind='accounts' and id=$2",[A,id]),/ACCOUNTS_HARD_DELETE_FORBIDDEN/);
  await assert.rejects(()=>tx('reject-deleted',id),/ACCOUNTS_INACTIVE_REFERENCE/);
  const restored=await call('restore',{request_id:uuid(),account_id:id,expected_version:6});assert.equal(restored.account.balance,960);assert.equal(restored.account.version,7);assert.equal(restored.account.include_in_assets,false);
  await d2.sync.sync({force:true});assert.equal(d2.map.get(id).version,7);assert.equal(d2.map.get(id).deletedAt,null);
  assert.equal((await call('create',input)).current_account.version,7); // replay receipt is immutable; readback is latest
  await pg.query("insert into public.lizhi_finance_records(user_id,kind,id,payload) values($1,'creditCards','linked-card',$2::jsonb)",[A,JSON.stringify({linkedPaymentAccountId:id})]);
  await assert.rejects(()=>call('delete',{request_id:uuid(),account_id:id,expected_version:7}),e=>e.code==='ACCOUNTS_LINKED_ACTIVE');
  // Every new relation trigger is exercised against the real P1/P2 schemas.
  const goalAccount=await call('create',{...input,request_id:uuid(),name:'Goals isolated'}),gid=goalAccount.account.id;
  await pg.query("insert into public.lizhi_finance_goals(id,user_id,month,goal_kind,target_amount,account_id) values($1,$2,'2026-12','savings',100,$3)",[uuid(),A,gid]);
  await assert.rejects(()=>call('delete',{request_id:uuid(),account_id:gid,expected_version:1}),e=>e.code==='ACCOUNTS_LINKED_ACTIVE');
  const fundAccount=await call('create',{...input,request_id:uuid(),name:'Fund isolated'}),fid=fundAccount.account.id,fgid=uuid();
  await pg.query("insert into public.lizhi_finance_goals(id,user_id,month,goal_kind,target_amount,account_id) values($1,$2,'2026-12','sinking_fund',100,$3)",[fgid,A,fid]);
  await pg.query("insert into public.lizhi_finance_sinking_funds(id,user_id,purpose,cadence_months,monthly_contribution,account_id) values($1,$2,'rent',3,100,$3)",[fgid,A,fid]);
  await assert.rejects(()=>call('delete',{request_id:uuid(),account_id:fid,expected_version:1}),e=>e.code==='ACCOUNTS_LINKED_ACTIVE');
  const salaryAccount=await call('create',{...input,request_id:uuid(),name:'Salary isolated'}),sid=salaryAccount.account.id;
  const categories=['food','daily','transport','savings','investible_cash','rent_reserve','insurance_reserve','credit_card_reserve'];
  const salaryLines=accountId=>categories.map(category=>({category,amount:1,accountRole:['food','daily','transport'].includes(category)?'first_bank_debit':category==='savings'?'first_bank_savings':category==='credit_card_reserve'?'ctbc_salary':'investment_cash_pool',accountId}));
  await pg.query("insert into public.lizhi_finance_salary_plans(user_id,month,expected_income,lines) values($1,'2026-12',8,$2::jsonb)",[A,JSON.stringify(salaryLines(sid))]);
  await assert.rejects(()=>call('delete',{request_id:uuid(),account_id:sid,expected_version:1}),e=>e.code==='ACCOUNTS_LINKED_ACTIVE');
  const tomb=await call('create',{...input,request_id:uuid(),name:'Deleted isolated'});await call('delete',{request_id:uuid(),account_id:tomb.account.id,expected_version:1});
  await assert.rejects(()=>pg.query("insert into public.lizhi_finance_goals(id,user_id,month,goal_kind,target_amount,account_id) values($1,$2,'2026-12','savings',100,$3)",[uuid(),A,tomb.account.id]),/ACCOUNTS_INACTIVE_REFERENCE|GOALS_ACCOUNT_NOT_OWNED/);
  await assert.rejects(()=>pg.query("insert into public.lizhi_finance_salary_plans(user_id,month,expected_income,lines) values($1,'2027-01',8,$2::jsonb)",[A,JSON.stringify(salaryLines(tomb.account.id))]),/ACCOUNTS_INACTIVE_REFERENCE|SALARY_PLAN_ACCOUNT_NOT_OWNED/);
  // SQL defense in depth independently rejects missing CAS / forbidden amount overwrite.
  for(const a of [{p_expected_version:null,p_fields:{name:'no CAS'}},{p_expected_version:7,p_fields:{initialBalance:9999}},{p_expected_version:7,p_fields:{owner_id:B}}]){
   const res=await admin.rpc('lizhi_finance_account_write',{p_owner:A,p_request_id:uuid(),p_action:'update',p_account_id:id,...a});assert.equal(res.error?.message,'ACCOUNTS_INVALID_ARGS');
  }
  assert.equal((await pg.query("select md5(string_agg(payload::text,'' order by id)) as digest from public.lizhi_finance_records where kind='transactions' and id<>'history' and id not like 'cloud-%'")).rows[0].digest,baseline);
  assert.equal((await pg.query("select count(*)::int n from public.lizhi_finance_records where kind='transactions' and id='history'")).rows[0].n,1);
  assert.equal((await pg.query("select has_function_privilege('authenticated','public.lizhi_finance_account_write(uuid,uuid,text,text,bigint,jsonb)','execute') as ok")).rows[0].ok,false);
  await assert.rejects(()=>pg.exec("set role anon; select public.lizhi_finance_account_list('11111111-1111-4111-8111-111111111111','all'); reset role"));await pg.exec('reset role');
  for(const claims of [{client_id:'third-party'},{azp:'third-party'},{is_anonymous:true}]){
   await assert.rejects(()=>pg.transaction(async t=>{await t.exec('set local role authenticated');await t.query("select set_config('request.jwt.claim.sub',$1,true)",[A]);await t.exec("set local test.allowed='true'");await t.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:A,aud:"authenticated",session_id:A,aal:"aal1",exp:4000000000,...claims})]);await t.query("select public.lizhi_finance_account_browser_write($1,'delete',$2,7,'{}','11111111-1111-4111-8111-111111111111')",[uuid(),id])}),/ACCOUNTS_FORBIDDEN/);
  }
  const mismatchedSession=await client(pg,A).rpc('lizhi_finance_account_browser_write',{p_request_id:uuid(),p_action:'delete',p_account_id:id,p_expected_version:7,p_fields:{},p_session_id:B});assert.equal(mismatchedSession.error?.message,'ACCOUNTS_FORBIDDEN');
  await assert.rejects(()=>pg.transaction(async t=>{await t.exec('set local role authenticated');await t.query("select set_config('request.jwt.claim.sub',$1,true)",[A]);await t.exec("set local test.allowed='false'");await t.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:A,aud:'authenticated',session_id:A,aal:'aal1'})]);await t.query("select public.lizhi_finance_account_browser_write($1,'delete',$2,7,'{}',$3)",[uuid(),id,A])}),/ACCOUNTS_FORBIDDEN/);
  const restoreIncluded=await call('restore',{request_id:uuid(),account_id:tomb.account.id,expected_version:2});assert.equal(restoreIncluded.account.include_in_assets,true);
 }finally{await pg.close()}
});
