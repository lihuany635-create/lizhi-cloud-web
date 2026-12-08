import test from 'node:test';import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createAutomaticMarketQuotes,parseYahooChart,validCached} from '../supabase/functions/lizhi-finance-quotes/automatic-us-quotes.mjs';
import {validateFinanceHoldingWrite as validate} from '../supabase/functions/lizhi-finance-site-mcp/finance-holdings-write-contract.mjs';
import {planLegacyUsAccountMigration} from '../finance/holdings/migration/legacy-us-plan.mjs';
import * as Edge from '../supabase/functions/_shared/finance-holdings-math.mjs';
const require=createRequire(import.meta.url),Domain=require('../finance/holdings/holdings-domain.js');
const now=Date.parse('2026-12-08T03:00:00Z'),iso=new Date(now).toISOString(),rid='11111111-1111-4111-8111-111111111111';
const meta=symbol=>({symbol,currency:symbol==='TWD=X'?'TWD':'USD',regularMarketPrice:symbol==='TWD=X'?32:150,regularMarketTime:now/1000,exchangeName:'NMS',instrumentType:symbol==='TWD=X'?'CURRENCY':'EQUITY',chartPreviousClose:149});
const body=m=>({chart:{error:null,result:[{meta:m}]}});
const quote={...parseYahooChart('US:AAPL',body(meta('AAPL')),now),fx:parseYahooChart('USD/TWD',body(meta('TWD=X')),now)};
const holding={id:'h',code:'US:AAPL',shares:0.125001,avgCost:120.1234};
const fee={broker:'Synthetic isolated broker',rate:0.001,perShare:0.005,minimum:1,flat:0.1,regulatoryRate:0.00002};
test('fractional US inputs remain strict, canonical and market-safe',()=>{
 const create={request_id:rid,code:'aapl',shares:0.125001,avg_cost:120.1234,tax_category:'auto',fee_schedule:fee};
 assert.equal(validate('finance_holding_create',create).args.fields.code,'US:AAPL');
 for(const extra of [{shares:0.0000001},{shares:Infinity},{code:'2330'},{tax_category:'etf'},{owner_id:rid},{note:'private'},{fee_schedule:{...fee,rate:0.2}},{fee_schedule:{...fee,user_id:rid}},{fee_schedule:{...fee,flat:0.000000001}}])assert.equal(validate('finance_holding_create',{...create,...extra}).ok,false,JSON.stringify(extra));
 assert.equal(validate('finance_holding_update',{request_id:rid,holding_id:'h',expected_version:1,fields:{fee_schedule:null}}).ok,true);
 assert.throws(()=>Domain.validateHolding({...holding,shares:0.0000001}));
});
test('fractional calculations, fee basis, market filter arithmetic and browser/Edge parity',()=>{
 const h={...holding,feeSchedule:fee};const q={'US:AAPL':quote};
 const row=Edge.computeHolding(h,quote,undefined,now);assert.equal(row.nativeMarketValue,18.75015);assert.equal(row.nativeSellFee,1.1);assert.equal(row.sellTax,0);assert.equal(row.netUnrealized,row.unrealized);
 assert.deepEqual(Domain.summarize([h],q,undefined,now),Edge.summarize([h],q,undefined,now));
 const unknown=Edge.summarize([holding],q,undefined,now);assert.equal(unknown.netValue,null);assert.equal(unknown.feesUnknownCount,1);assert.equal(unknown.rows[0].unrealizedBasis,'before_fees');
 const tiny=Edge.summarize([{...holding,shares:0.000001,avgCost:0.0001}],{'US:AAPL':{...quote,price:0.0002}},undefined,now);
 assert.equal(tiny.rows[0].nativeCost,1e-10);assert.equal(tiny.marketValue,6.4e-9);assert.equal(tiny.rows[0].weight,100);assert.equal(tiny.unrealizedPct,100);
 const overflow=Edge.computeHolding({...holding,shares:1e9},{...quote,price:1e8},undefined,now);assert.equal(overflow.missingReason,'valuation_overflow');
});
test('Yahoo parser rejects venue/currency/symbol/direction/future/old/oversized price',()=>{
 for(const patch of [{symbol:'NVDA'},{currency:'TWD'},{exchangeName:'TSX'},{instrumentType:'CRYPTOCURRENCY'},{regularMarketPrice:0},{regularMarketPrice:1e9},{regularMarketTime:now/1000+3600},{regularMarketTime:now/1000-6*86400}])assert.equal(parseYahooChart('US:AAPL',body({...meta('AAPL'),...patch}),now),null);
 assert.equal(parseYahooChart('USD/TWD',body({...meta('TWD=X'),symbol:'USDTWD=X'}),now),null);
 assert.equal(parseYahooChart('USD/TWD',body({...meta('TWD=X'),regularMarketPrice:1/32}),now),null);
 assert.equal(parseYahooChart('US:BRK.B',body(meta('BRK-B')),now).code,'US:BRK.B');
});
test('automatic provider has fixed endpoints, no private inputs, dedup/TTL and more than ten positions',async()=>{
 const calls=[];let time=now;
 const provider=createAutomaticMarketQuotes({now:()=>time,fetchImpl:async(u,o)=>{assert.equal(o.redirect,'manual');assert.equal(u.host,'query1.finance.yahoo.com');assert.deepEqual([...u.searchParams.keys()],['interval','range']);calls.push(u.pathname);return Response.json(body(meta(decodeURIComponent(u.pathname.split('/').pop()))))}});
 const codes=Array.from({length:12},(_,i)=>'US:A'+String.fromCharCode(65+i));
 const [a]=await Promise.all([provider(codes),provider(codes)]);assert.equal(Object.keys(a.quotes).length,12);assert.equal(calls.length,13);
 await provider(codes);assert.equal(calls.length,13);time+=61000;await provider(['AAPL']);assert.equal(calls.length,15);
 await assert.rejects(()=>provider(['https://evil.invalid']));
});
test('persistent public cache survives cold start, preserves source times and never fabricates zero',async()=>{
 let rows={},time=now,up=true,reads=0,writes=0;
 const cacheAdapter={loadMany:async()=>{reads++;return structuredClone(rows)},saveMany:async r=>{writes++;rows={...rows,...r}}};
 const factory=()=>createAutomaticMarketQuotes({now:()=>time,cacheAdapter,fetchImpl:async u=>{if(!up)return new Response('',{status:503});return Response.json(body(meta(decodeURIComponent(u.pathname.split('/').pop()))))}});
 const first=await factory()(['AAPL']);assert.equal(first.quotes['US:AAPL'].price,150);assert.equal(writes,1);
 up=false;time+=3600000;const cold=await factory()(['AAPL']);const q=cold.quotes['US:AAPL'];assert.equal(q.price,150);assert.equal(q.quotedAt,iso);assert.equal(q.stale,true);assert.equal(q.fx.stale,true);assert.equal(reads,2);
 const sum=Edge.summarize([holding],{'US:AAPL':q},undefined,time);assert.ok(sum.marketValue>0);assert.equal(sum.completeMarketValue,null);assert.equal(sum.rows[0].currentMarketValue,null);
 assert.equal(validCached('US:AAPL',{...rows['US:AAPL'],code:'US:NVDA'},time),false);
 time+=31*86400000;const expired=await factory()(['AAPL']);assert.deepEqual(expired.quotes,{});assert.deepEqual(expired.failed,['US:AAPL']);
});
test('redirect, network, malformed and oversized bodies cannot create a quote',async()=>{
 for(const fetchImpl of [async()=>new Response('',{status:302,headers:{location:'https://evil.invalid'}}),async()=>{throw Error('network')},async()=>Response.json({oops:true}),async()=>new Response('x'.repeat(262145))]){
  const out=await createAutomaticMarketQuotes({now:()=>now,fetchImpl})(['AAPL']);assert.deepEqual(out.quotes,{});assert.deepEqual(out.failed,['US:AAPL']);
 }
});
const account={id:'legacy-us',name:'美股(略算)',version:4,state:'active',currency:'TWD',balance:90704};
const foreign={id:'dollars',name:'美金(略算)',balance:12345,state:'active'};
const manifest=[{id:'h',code:'US:AAPL',shares:0.125001,version:2}];
const report={holdings:[{...manifest[0],native_market_value:18.75,market_value:600,price_source:'regular_market',quoted_at:iso,usd_twd:quote.fx,stale:false}],quote_status:'ok',totals:{partial_valuation:false,complete_market_value:600}};
test('legacy migration planner requires exact confirmed manifest and fresh valuation; never writes either account',async()=>{
 const calls=[];const call=async(name,args)=>{calls.push(name);assert.ok(['finance_account_list','finance_holdings'].includes(name));return name==='finance_account_list'?{accounts:[account,foreign]}:report};
 const input={call,accountId:account.id,expectedVersion:4,expectedHoldings:manifest,now};
 const plan=await planLegacyUsAccountMigration(input);assert.equal(plan.status,'plan_only');assert.equal(plan.writes_performed,0);assert.equal(plan.requires_atomic_revalidation,true);assert.deepEqual(plan.protected_account_ids,['dollars']);
 for(const patch of [{expectedVersion:3},{expectedHoldings:[{...manifest[0],shares:1}]},{expectedHoldings:[{...manifest[0],version:1}]},{expectedHoldings:[]}])await assert.rejects(()=>planLegacyUsAccountMigration({...input,...patch}));
 for(const patch of [{stale:true},{usd_twd:{...quote.fx,pair:'TWD/USD'}},{quoted_at:'2026-11-01T00:00:00Z'},{price_source:'manual'}])await assert.rejects(()=>planLegacyUsAccountMigration({...input,call:async name=>name==='finance_account_list'?{accounts:[account,foreign]}:{...report,holdings:[{...report.holdings[0],...patch}]}}));
 assert.equal(foreign.balance,12345);assert.ok(calls.every(n=>!n.includes('update')&&!n.includes('archive')));
});

test('warm cache and response reject source timestamp rollback even before persistence',async()=>{
 let time=now,at=now,saves=0;
 const provider=createAutomaticMarketQuotes({now:()=>time,cacheAdapter:{loadMany:async()=>({}),saveMany:async()=>{saves++}},fetchImpl:async u=>Response.json(body({...meta(decodeURIComponent(u.pathname.split('/').pop())),regularMarketTime:at/1000}))});
 await provider(['AAPL']);time+=61000;at-=3600000;
 const out=await provider(['AAPL']);assert.equal(out.quotes['US:AAPL'].quotedAt,iso);assert.equal(out.quotes['US:AAPL'].staleReason,'out_of_order');assert.equal(out.quotes['US:AAPL'].fx.at,iso);assert.equal(saves,1);
});

test('oversized otherwise legal quantities fail closed at the valuation precision boundary',()=>{
 const r=Edge.computeHolding({...holding,shares:999999999.999999,avgCost:123456.1234},{...quote,price:10000},undefined,now);
 assert.equal(r.hasQuote,false);assert.equal(r.missingReason,'valuation_precision_limit');assert.equal(r.nativeCost,null);
});
test('browser preserves last FX and stale flag when new stock response lacks FX, including page reload',async()=>{
 const Store=require('../finance/holdings/holdings-store.js'),Ui=require('../finance/holdings/holdings-ui.js');
 const store=Store.create({backend:Store.memoryBackend()});await store.save(holding);let q=quote;
 const ui=Ui.create({store,now:()=>new Date(now),quotes:{fetchQuotes:async()=>({quotes:{'US:AAPL':q},fetchedAt:iso,failed:[]})}});
 await ui.load();await new Promise(setImmediate);const first=ui.assetValuation().marketValue;
 q={...quote,price:160,fx:null};await ui.refresh();const s=ui.assetValuation();assert.ok(s.marketValue>first);assert.equal(s.partial,true);assert.equal(s.completeMarketValue,null);
 const cached=await store.getMeta('lastQuotes');assert.equal(cached.quotes['US:AAPL'].fx.stale,true);assert.equal(cached.quotes['US:AAPL'].fx.at,iso);
});

test('unknown total net asset value is null even when no single holding has ever been priced',()=>{
 const s=Edge.summarize([holding],{},undefined,now);assert.equal(s.netValue,null);assert.equal(s.completeMarketValue,null);assert.equal(s.unrealizedBasis,'unknown');
});

test('original Site candidate owner-authenticates fractional writes and sends a single HTTPS POST',async()=>{
 const {handleMcp}=await import('../finance/sites/us-portfolio-candidate/worker.mjs');
 const env={SITE_FINANCE_OWNER_EMAIL:'owner@example.com',LIZHI_FINANCE_SITE_MCP_TOKEN:'a'.repeat(64)};
 const owner={'oai-authenticated-user-id':'trusted-owner','oai-authenticated-user-email':'owner@example.com'};
 const args={request_id:rid,code:'AAPL',shares:0.125001,avg_cost:120.1234,tax_category:'auto',fee_schedule:fee};
 const request=headers=>new Request('https://original.invalid/mcp',{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'finance_holding_create',arguments:args}})});
 let n=0;const forward=async(u,o)=>{n++;assert.equal(o.method,'POST');assert.equal(o.redirect,'manual');assert.ok(u.startsWith('https://'));assert.deepEqual(JSON.parse(new TextDecoder().decode(o.body)).params.arguments,args);return Response.json({jsonrpc:'2.0',id:1,result:{content:[{type:'text',text:'isolated transport only'}]}})};
 for(const headers of [{},{'oai-authenticated-user-email':'owner@example.com'},{...owner,'oai-authenticated-user-email':'other@example.com'},{...owner,origin:'https://evil.invalid'}])assert.equal((await (await handleMcp(request(headers),env,forward)).json()).result.isError,true);
 assert.equal(n,0);assert.ok(!(await (await handleMcp(request(owner),env,forward)).json()).result.isError);assert.equal(n,1);
});

test('partial valuations never present a priced subtotal share as complete investment weight',()=>{
 const s=Edge.summarize([holding,{...holding,id:'missing',code:'US:VOO'}],{'US:AAPL':quote},undefined,now);
 assert.equal(s.rows[0].weight,null);assert.equal(s.rows[0].knownWeightPct,100);assert.equal(s.rows[0].weightBasis,'priced_subtotal');assert.equal(s.netValue,null);
});

test('formal-source requests identify the public client; HTTP/JSON/network failures remain distinct and sanitized',async()=>{
 for(const [fetchImpl,expected]of [
  [async(u,o)=>{assert.match(o.headers['user-agent'],/lizhi-finance-quotes/);assert.equal(o.headers.authorization,undefined);return new Response('',{status:429})},'US_HTTP_429'],
  [async()=>new Response('bad-json'),'US_INVALID_RESPONSE'],
  [async()=>{throw Error('private-transport-detail')},'US_NETWORK_ERROR']
 ]){
  const out=await createAutomaticMarketQuotes({now:()=>now,fetchImpl})(['AAPL']);
  assert.equal(out.upstreamErrors['US:AAPL'],expected);assert.equal(out.upstreamErrors['USD/TWD'],expected);assert.doesNotMatch(JSON.stringify(out),/private-transport-detail/);
 }
});
