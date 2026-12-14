// Read-only fixed public-market endpoint. Never sends owner IDs, quantities, costs or credentials.
import {fetchQuotes as taiwanQuotes,QuoteError} from './quote-core.mjs';
export const HK_CODE=/^HK:(?!0000)[0-9]{4}$/;
const HK_RATES={symbol:"HKDTWD=X",min:1,max:30};
const US=/^US:[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z0-9]{1,2})?$/;
const TW=/^[0-9]{4,6}[A-Z]?$/;
const VENUES=new Set(['NMS','NGM','NCM','NYQ','PCX','ASE','BTS','BATS','NASDAQ','NYSE','NYSEARCA']);
const MAX_AGE=5*86400000,TTL=60000,MAX_BODY=262144;
export function canonicalSymbol(value){
 if(typeof value!=='string'||value.length>20)return null;
 let code=value.trim().toUpperCase();
 // Explicit HKdddd also works with older ChatGPT connector catalog schemas.
 if(/^HK[0-9]{4}$/.test(code))code="HK:"+code.slice(2);
 const m=/^(?:HK:(0?\d{1,4})|(0?\d{1,4})\.HK)$/.exec(code);
 if(m){const n=Number(m[1]??m[2]);return n>0&&n<10000?"HK:"+String(n).padStart(4,"0"):null;}
 if(/^[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z0-9]{1,2})?$/.test(code))code='US:'+code;
 return US.test(code)||TW.test(code)?code:null;
}
const fxFor=c=>c==='USD/TWD'?{symbol:'TWD=X',min:10,max:100}:c==='HKD/TWD'?HK_RATES:null;
const providerSymbol=c=>fxFor(c)?.symbol??(HK_CODE.test(c)?c.slice(3)+'.HK':c.slice(3).replace('.', '-'));
const numeric=v=>typeof v==='number'&&Number.isFinite(v)&&v>0;
function time(v,now){return Number.isSafeInteger(v)&&v>0&&v*1000<=now+300000&&now-v*1000<=MAX_AGE?new Date(v*1000).toISOString():null}
export function parseYahooChart(code,body,now=Date.now()){
 const rows=body?.chart?.result;if(body?.chart?.error||!Array.isArray(rows)||rows.length!==1)return null;
 const m=rows[0]?.meta,fx=fxFor(code),expected=providerSymbol(code);
 const at=time(m?.regularMarketTime,now);
 if(m?.symbol!==expected||!at||!numeric(m.regularMarketPrice))return null;
 if(fx)return m.currency==='TWD'&&(code==='USD/TWD'||m.exchangeName==='CCY')&&m.instrumentType==='CURRENCY'&&m.regularMarketPrice>=fx.min&&m.regularMarketPrice<=fx.max?
  {pair:code,rate:m.regularMarketPrice,at,source:'yahoo-finance',url:'https://finance.yahoo.com/quote/'+encodeURIComponent(expected)+'/'}:null;
 const hk=HK_CODE.test(code),us=US.test(code);
 if((!hk&&!us)||m.currency!==(hk?'HKD':'USD')||!(hk?m.exchangeName==='HKG':VENUES.has(m.exchangeName))||!['EQUITY','ETF'].includes(m.instrumentType)||m.regularMarketPrice>1e8)return null;
 const prev=body.chart.result[0]?.indicators?.quote?.[0]?.close;
 const times=body.chart.result[0]?.timestamp;
 const index=hk&&Array.isArray(prev)&&Array.isArray(times)?times.findLastIndex(t=>Number.isSafeInteger(t)&&t<=m.regularMarketTime):-1;
 const last=index>0?prev.slice(0,index).filter(numeric).at(-1):null;
 return {code,currency:hk?'HKD':'USD',market:hk?'hk':'us',exchange:m.exchangeName,instrument:m.instrumentType==='ETF'?'etf':'stock',price:m.regularMarketPrice,
  prevClose:hk?(last??null):(numeric(m.chartPreviousClose)?m.chartPreviousClose:null),quotedAt:at,name:String(m.longName||m.shortName||expected).slice(0,80),
  source:'yahoo-finance',priceSource:'regular_market',sourceUrl:'https://finance.yahoo.com/quote/'+encodeURIComponent(expected)+'/'};
}
async function boundedJson(res){
 if(!res.body)throw Error('US_INVALID_RESPONSE');const reader=res.body.getReader(),parts=[];let size=0;
 try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.length;if(size>MAX_BODY)throw Error('US_RESPONSE_TOO_LARGE');parts.push(r.value)}}finally{try{await reader.cancel()}catch{}}
 const bytes=new Uint8Array(size);let at=0;for(const p of parts){bytes.set(p,at);at+=p.length}return JSON.parse(new TextDecoder().decode(bytes));
}
export function validCached(code,v,now=Date.now()){
 const fx=fxFor(code),hk=HK_CODE.test(code);
 const t=Date.parse(fx?v?.at:v?.quotedAt),cached=Date.parse(v?.cachedAt);
 if(!Number.isFinite(t)||t>now+300000||now-t>30*86400000||!Number.isFinite(cached)||cached>now+300000||v?.source!=='yahoo-finance')return false;
 return fx?v.pair===code&&numeric(v.rate)&&v.rate>=fx.min&&v.rate<=fx.max:
  (hk||US.test(code))&&v.code===code&&v.currency===(hk?'HKD':'USD')&&numeric(v.price)&&v.price<=1e8&&(hk?v.exchange==='HKG':VENUES.has(v.exchange))&&['stock','etf'].includes(v.instrument);
}
export function createAutomaticMarketQuotes({fetchImpl=fetch,fetchTw=taiwanQuotes,now=Date.now,cacheAdapter=null,enabled=true}={}){
 const cache=new Map(),pending=new Map();
 async function get(code,outerSignal,persisted,saves,errors){
  let old=cache.get(code);if(old&&now()-old.fetched<TTL)return {...old.value};
  if(pending.has(code))return pending.get(code);
  const work=(async()=>{
   if(!old&&validCached(code,persisted?.[code],now()))old={value:persisted[code],fetched:Date.parse(persisted[code].cachedAt)};
   if(!enabled||outerSignal?.aborted){errors[code]=!enabled?'US_AUTOMATIC_DISABLED':'US_TIMEOUT';return old?{...old.value,stale:true}:null;}
   const symbol=providerSymbol(code),url=new URL('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(symbol));
   url.searchParams.set('interval','1d');url.searchParams.set('range','5d');
   try{
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
    let value;try{const res=await fetchImpl(url,{headers:{accept:'application/json','user-agent':'Mozilla/5.0 (compatible; lizhi-finance-quotes)'},redirect:'manual',signal:outerSignal?AbortSignal.any([controller.signal,outerSignal]):controller.signal});
     if(!res.ok)throw Error('US_HTTP_'+res.status);value=parseYahooChart(code,await boundedJson(res),now());if(!value)throw Error('US_INVALID_RESPONSE');
    }finally{clearTimeout(timer)}
    if(old&&Date.parse(value.quotedAt||value.at)<Date.parse(old.value.quotedAt||old.value.at))return {...old.value,stale:true,staleReason:'out_of_order'};
    saves[code]={...value,cachedAt:new Date(now()).toISOString()};
    cache.set(code,{value,fetched:now()});if(cache.size>200)cache.delete(cache.keys().next().value);return {...value};
   }catch(error){
    errors[code]=/^US_(?:HTTP_\d{3}|INVALID_RESPONSE|RESPONSE_TOO_LARGE)$/.test(error?.message||'')?error.message:(error?.name==='SyntaxError'?'US_INVALID_RESPONSE':outerSignal?.aborted||error?.name==='AbortError'?'US_TIMEOUT':'US_NETWORK_ERROR');
    // An outage never overwrites the last valid price or advances its source time.
    if(old)return {...old.value,stale:true,staleReason:'upstream_unavailable',lastSuccessfulFetch:new Date(old.fetched).toISOString()};
    return null;
   }
  })();pending.set(code,work);try{return await work}finally{pending.delete(code)}
 }
 return async function quotes(input){
  if(!Array.isArray(input)||!input.length||input.length>200)throw new QuoteError(400,'TOO_MANY_CODES');
  const codes=[...new Set(input.map(canonicalSymbol))];if(codes.includes(null))throw new QuoteError(400,'INVALID_CODE');
  let persisted={};const saves={},errors={};
  const overseas=codes.filter(c=>US.test(c)||HK_CODE.test(c));
  const pairs=[...new Set(overseas.map(c=>HK_CODE.test(c)?'HKD/TWD':'USD/TWD'))];
  if(cacheAdapter&&[...overseas,...pairs].some(c=>!cache.has(c)||now()-cache.get(c).fetched>=TTL)){try{persisted=await cacheAdapter.loadMany([...overseas,...pairs]);}catch{}}
  const budget=new AbortController(),deadline=setTimeout(()=>budget.abort(),7000);
  const tw=codes.filter(c=>TW.test(c)),out={quotes:{},failed:[],missing:[],fetchedAt:new Date(now()).toISOString(),source:'mixed-market'};
  const twJob=tw.length?Promise.resolve().then(()=>fetchTw(tw)).then(r=>{Object.assign(out.quotes,r.quotes);out.failed.push(...r.failed||[]);out.missing.push(...r.missing||[])},()=>out.failed.push(...tw)):Promise.resolve();
  const fx={};const fxJob=Promise.all(pairs.map(pair=>get(pair,budget.signal,persisted,saves,errors).then(r=>{fx[pair]=r})));let next=0;
  const jobs=overseas;
  await Promise.all(Array.from({length:Math.min(4,jobs.length)},async()=>{while(next<jobs.length){const code=jobs[next++],q=await get(code,budget.signal,persisted,saves,errors);if(q)out.quotes[code]=q;else out.failed.push(code)}}));
  await Promise.all([twJob,fxJob]);for(const code of overseas)if(out.quotes[code])out.quotes[code]={...out.quotes[code],fx:fx[HK_CODE.test(code)?'HKD/TWD':'USD/TWD']??null};
  clearTimeout(deadline);
  if(cacheAdapter&&Object.keys(saves).length){try{await cacheAdapter.saveMany(saves)}catch{/* Read-only valuation remains valid when cache persistence fails. */}}
  out.upstreamErrors=errors;return out;
 };
}
