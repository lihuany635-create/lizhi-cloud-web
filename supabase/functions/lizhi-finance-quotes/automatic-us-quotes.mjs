// Read-only fixed public-market endpoint. Never sends owner IDs, quantities, costs or credentials.
import {fetchQuotes as taiwanQuotes,QuoteError} from './quote-core.mjs';
const US=/^US:[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z0-9]{1,2})?$/;
const TW=/^[0-9]{4,6}[A-Z]?$/;
const VENUES=new Set(['NMS','NGM','NCM','NYQ','PCX','ASE','BTS','BATS','NASDAQ','NYSE','NYSEARCA']);
const MAX_AGE=5*86400000,TTL=60000,MAX_BODY=262144;
export function canonicalSymbol(value){
 if(typeof value!=='string'||value.length>20)return null;
 let code=value.trim().toUpperCase();
 if(/^[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z0-9]{1,2})?$/.test(code))code='US:'+code;
 return US.test(code)||TW.test(code)?code:null;
}
const numeric=v=>typeof v==='number'&&Number.isFinite(v)&&v>0;
function time(v,now){return Number.isSafeInteger(v)&&v>0&&v*1000<=now+300000&&now-v*1000<=MAX_AGE?new Date(v*1000).toISOString():null}
export function parseYahooChart(code,body,now=Date.now()){
 const rows=body?.chart?.result;if(body?.chart?.error||!Array.isArray(rows)||rows.length!==1)return null;
 const m=rows[0]?.meta,fx=code==='USD/TWD',expected=fx?'TWD=X':code.slice(3).replace('.', '-');
 const at=time(m?.regularMarketTime,now);
 if(m?.symbol!==expected||!at||!numeric(m.regularMarketPrice))return null;
 if(fx)return m.currency==='TWD'&&m.instrumentType==='CURRENCY'&&m.regularMarketPrice>=10&&m.regularMarketPrice<=100?
  {pair:'USD/TWD',rate:m.regularMarketPrice,at,source:'yahoo-finance',url:'https://finance.yahoo.com/quote/TWD%3DX/'}:null;
 if(!US.test(code)||m.currency!=='USD'||!VENUES.has(m.exchangeName)||!['EQUITY','ETF'].includes(m.instrumentType)||m.regularMarketPrice>1e8)return null;
 return {code,currency:'USD',market:'us',exchange:m.exchangeName,instrument:m.instrumentType==='ETF'?'etf':'stock',price:m.regularMarketPrice,
  prevClose:numeric(m.chartPreviousClose)?m.chartPreviousClose:null,quotedAt:at,name:String(m.longName||m.shortName||expected).slice(0,80),
  source:'yahoo-finance',priceSource:'regular_market',sourceUrl:'https://finance.yahoo.com/quote/'+encodeURIComponent(expected)+'/'};
}
async function boundedJson(res){
 if(!res.body)throw Error('US_INVALID_RESPONSE');const reader=res.body.getReader(),parts=[];let size=0;
 try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.length;if(size>MAX_BODY)throw Error('US_RESPONSE_TOO_LARGE');parts.push(r.value)}}finally{try{await reader.cancel()}catch{}}
 const bytes=new Uint8Array(size);let at=0;for(const p of parts){bytes.set(p,at);at+=p.length}return JSON.parse(new TextDecoder().decode(bytes));
}
export function validCached(code,v,now=Date.now()){
 const t=Date.parse(code==='USD/TWD'?v?.at:v?.quotedAt),cached=Date.parse(v?.cachedAt);
 if(!Number.isFinite(t)||t>now+300000||now-t>30*86400000||!Number.isFinite(cached)||cached>now+300000||v?.source!=='yahoo-finance')return false;
 return code==='USD/TWD'?v.pair==='USD/TWD'&&numeric(v.rate)&&v.rate>=10&&v.rate<=100:
  US.test(code)&&v.code===code&&v.currency==='USD'&&numeric(v.price)&&v.price<=1e8&&VENUES.has(v.exchange)&&['stock','etf'].includes(v.instrument);
}
export function createAutomaticMarketQuotes({fetchImpl=fetch,fetchTw=taiwanQuotes,now=Date.now,cacheAdapter=null,enabled=true}={}){
 const cache=new Map(),pending=new Map();
 async function get(code,outerSignal,persisted,saves,errors){
  let old=cache.get(code);if(old&&now()-old.fetched<TTL)return {...old.value};
  if(pending.has(code))return pending.get(code);
  const work=(async()=>{
   if(!old&&validCached(code,persisted?.[code],now()))old={value:persisted[code],fetched:Date.parse(persisted[code].cachedAt)};
   if(!enabled||outerSignal?.aborted){errors[code]=!enabled?'US_AUTOMATIC_DISABLED':'US_TIMEOUT';return old?{...old.value,stale:true}:null;}
   const symbol=code==='USD/TWD'?'TWD=X':code.slice(3).replace('.', '-'),url=new URL('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(symbol));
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
  if(cacheAdapter&&codes.some(c=>US.test(c)&&(!cache.has(c)||now()-cache.get(c).fetched>=TTL))){try{persisted=await cacheAdapter.loadMany([...codes.filter(c=>US.test(c)),'USD/TWD']);}catch{}}
  const budget=new AbortController(),deadline=setTimeout(()=>budget.abort(),7000);
  const us=codes.filter(c=>US.test(c)),tw=codes.filter(c=>TW.test(c)),out={quotes:{},failed:[],missing:[],fetchedAt:new Date(now()).toISOString(),source:'mixed-market'};
  const twJob=tw.length?Promise.resolve().then(()=>fetchTw(tw)).then(r=>{Object.assign(out.quotes,r.quotes);out.failed.push(...r.failed||[]);out.missing.push(...r.missing||[])},()=>out.failed.push(...tw)):Promise.resolve();
  let fx=null;const fxJob=us.length?get('USD/TWD',budget.signal,persisted,saves,errors).then(r=>{fx=r}):Promise.resolve();let next=0;
  const jobs=us;
  await Promise.all(Array.from({length:Math.min(4,jobs.length)},async()=>{while(next<jobs.length){const code=jobs[next++],q=await get(code,budget.signal,persisted,saves,errors);if(q)out.quotes[code]=q;else out.failed.push(code)}}));
  await Promise.all([twJob,fxJob]);for(const code of us)if(out.quotes[code])out.quotes[code]={...out.quotes[code],fx};
  clearTimeout(deadline);
  if(cacheAdapter&&Object.keys(saves).length){try{await cacheAdapter.saveMany(saves)}catch{/* Read-only valuation remains valid when cache persistence fails. */}}
  out.upstreamErrors=errors;return out;
 };
}
