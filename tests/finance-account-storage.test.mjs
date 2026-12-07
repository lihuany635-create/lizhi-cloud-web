import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),Storage=require('../finance/storage/finance-db.js'),Cloud=require('../finance/sync/finance-sync-store.js');
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
test('IndexedDB account edits, in-flight conflict preservation and blank-device history after soft deletion',{skip:!process.env.ACCOUNTS_IDB_MODULE},async()=>{
 const {IDBFactory}=await import(process.env.ACCOUNTS_IDB_MODULE);globalThis.indexedDB=new IDBFactory();globalThis.LizhiAuth={user:{id:A}};
 try{
  const created=await Storage.accounts.create({name:'Isolated',type:'bank',initialBalance:100,currency:'TWD',includeInAssets:true});assert.equal(created.version,0);assert.equal(created.accountOwner,A);assert.ok(created.accountRequestId);
  await assert.rejects(()=>Storage.accounts.update(created.id,{initialBalance:200}),e=>e.code==='ACCOUNTS_BALANCE_IMMUTABLE');
  globalThis.LizhiAuth.user={id:B};await assert.rejects(()=>Storage.accounts.list(),e=>e.code==='FINANCE_LEDGER_OWNER_MISMATCH');await assert.rejects(()=>Storage.accounts.get(created.id),e=>e.code==='FINANCE_LEDGER_OWNER_MISMATCH');await assert.rejects(()=>Storage.transactions.list(),e=>e.code==='FINANCE_LEDGER_OWNER_MISMATCH');await assert.rejects(()=>Storage.accounts.update(created.id,{name:'cross'}),e=>e.code==='FINANCE_LEDGER_OWNER_MISMATCH');globalThis.LizhiAuth.user={id:A};
  const remote={...created,version:1,accountDirty:false,accountRequestId:null};await Storage.sync.put('accounts',remote,{expectedRequestId:created.accountRequestId});
  const edit=await Storage.accounts.update(created.id,{name:'edit one'});const newer=await Storage.accounts.update(created.id,{name:'edit two'});
  assert.notEqual(edit.accountRequestId,newer.accountRequestId);
  await Storage.sync.put('accounts',{...remote,name:'edit one',version:2},{expectedRequestId:edit.accountRequestId});
  assert.equal((await Storage.accounts.get(created.id)).name,'edit one');
  assert.equal((await Storage.settings.get('account-conflict:'+A+':'+created.id)).value.local.name,'edit two');
  // A fresh device receives the tombstone AND the original historical transaction.
  globalThis.indexedDB=new IDBFactory();
  await Storage.sync.put('accounts',{...remote,version:3,deletedAt:'2026-12-07T00:00:00Z'});
  await Storage.sync.put('categories',{id:'food',name:'Food',type:'expense',archived:false});
  const historical={id:'history',type:'expense',accountId:created.id,categoryId:'food',amount:20,date:'2026-12-01'};
  assert.equal(await Storage.sync.referencesPresent(historical),true);
  await Storage.sync.put('transactions',historical);assert.equal((await Storage.transactions.list()).length,1);
  await assert.rejects(()=>Storage.transactions.create({...historical,id:'new'}),e=>e.code==='ARCHIVED_REFERENCE');
  assert.equal((await Storage.accounts.list()).length,0);
 }finally{delete globalThis.indexedDB;delete globalThis.LizhiAuth}
});
test('cloud list rejects changing identities and never relabels another owner record',async()=>{
 const make=(rows,changed=false)=>{
  let sessions=0;
  return {
   auth:{getSession:async()=>({data:{session:{user:{id:changed&&sessions++?B:A}}}})},
   from(){
    let filter;
    const q={select(c){assert.ok(c.includes('user_id'));return q},eq(k,v){filter=[k,v];return q},then(resolve){assert.deepEqual(filter,['user_id',A]);return Promise.resolve({data:rows}).then(resolve)}};
    return q;
   }
  };
 };
 await assert.rejects(()=>Cloud.list({client:make([{user_id:B,kind:'accounts',id:'b-private',payload:{name:'B'}}])}),e=>e.code==='ACCOUNTS_IDENTITY_CHANGED');
 await assert.rejects(()=>Cloud.list({client:make([],true)}),e=>e.code==='ACCOUNTS_IDENTITY_CHANGED');
 const rows=await Cloud.list({client:make([{user_id:A,kind:'accounts',id:'mine',payload:{name:'A'}}])});assert.equal(rows[0].payload.accountOwner,A);
});
test('browser cannot upload another owners local account or continue without a bound session',async()=>{
 const db={auth:{getSession:async()=>({data:{session:{user:{id:B},access_token:'x.'+btoa(JSON.stringify({session_id:B}))+'.x'}}})},from(){throw Error('must not query')},rpc(){throw Error('must not write')}};
 await assert.rejects(()=>Cloud.upsert([{kind:'accounts',record:{id:'a',accountOwner:A,accountRequestId:A}}],{client:db}),e=>e.code==='ACCOUNTS_OWNER_MISMATCH');
});
