import {createAutomaticMarketQuotes,canonicalSymbol} from "./automatic-us-quotes.mjs";
// Candidate: read-only market data. Never send account IDs, quantities, costs or credentials to the browser.
import {CODE_RE as TW_CODE,QuoteError,fetchQuotes as fetchTaiwan} from "./quote-core.mjs";
export const US_CODE=/^US:[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z0-9]{1,2})?$/;
export const HOLDING_CODE=/^(?:[0-9]{4,6}[A-Z]?|HK:(?!0000)[0-9]{4}|US:[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z0-9]{1,2})?)$/;
const EXCHANGES=new Set(["NASDAQ","NYSE","NYSE ARCA","NYSE AMERICAN","NYSE MKT","CBOE","BATS","CBOE BZX","IEX"]);
const TTL=15*60_000,MAX_AGE=5*24*60*60_000,MAX_CACHE=160;
export function normalizeMarketCodes(value,max=30){
  if(!Array.isArray(value)||!value.length)throw new QuoteError(400,"CODES_REQUIRED");
  if(value.length>500)throw new QuoteError(400,"TOO_MANY_CODES");
  if(value.some(x=>typeof x!=="string"||x.length>30||!canonicalSymbol(x)))throw new QuoteError(400,"INVALID_CODE");
  const codes=[...new Set(value.map(input=>{const code=canonicalSymbol(input);if(code===null)throw new QuoteError(400,"INVALID_CODE");return code;}))];
  if(codes.length>max)throw new QuoteError(400,"TOO_MANY_CODES");
  return codes;
}
const pos=x=>((typeof x==="string"&&/^\d+(?:\.\d+)?$/.test(x))||typeof x==="number")&&Number.isFinite(Number(x))&&Number(x)>0?Number(x):null;
const stamp=(input,now)=>{
  const unix=pos(input);
  if(!unix||!Number.isSafeInteger(unix)||unix>1e11)return null;
  const ms=unix*1000;
  return ms<=now+300_000&&now-ms<=MAX_AGE?new Date(ms).toISOString():null;
};
export function normalizeUsQuote(code,row,now=Date.now()){
  if(!US_CODE.test(code)||String(row?.symbol??"").toUpperCase()!==code.slice(3)||row.currency!=="USD"||!EXCHANGES.has(String(row.exchange).toUpperCase()))return null;
  const price=pos(row.close),quotedAt=stamp(row.timestamp,now);
  if(!price||!quotedAt||price>1e8)return null;
  return {code,price,prevClose:pos(row.previous_close),quotedAt,market:"us",exchange:String(row.exchange).toUpperCase(),priceSource:"us_reference",currency:"USD",name:String(row.name??code.slice(3)).slice(0,80),source:"twelve-data"};
}
export function normalizeUsdTwd(row,now=Date.now()){
  const rate=pos(row?.rate),at=stamp(row?.timestamp,now);
  return row?.symbol==="USD/TWD"&&rate&&rate>=10&&rate<=100&&at?{rate,at,source:"twelve-data",pair:"USD/TWD"}:null;
}
export function createMarketQuotes({apiKey="",fetchImpl=fetch,fetchTw=fetchTaiwan,now=Date.now}={}){
  const cache=new Map(),pending=new Map();
  const recent=key=>{const row=cache.get(key);return row&&now()-row.at<(row.value?TTL:60_000);};
  async function get(path,symbol,convert){
    const key=path+":"+symbol,old=cache.get(key);
    if(recent(key))return old.value;
    if(pending.has(key))return pending.get(key);
    const task=(async()=>{
      const url=new URL(path,"https://api.twelvedata.com");
      url.searchParams.set("symbol",symbol);
      if(path==="/quote")url.searchParams.set("country","United States");
      // Server side only; never log the request URL or forward provider errors.
      url.searchParams.set("apikey",apiKey);
      const res=await fetchImpl(url,{signal:AbortSignal.timeout(5500),redirect:"manual",headers:{accept:"application/json"}});
      if(!res.ok)throw new Error("US_PROVIDER_FAILED");
      const json=await res.json();
      if(json?.status==="error"){
        if([400,404].includes(Number(json.code))){cache.set(key,{value:null,at:now()});if(cache.size>MAX_CACHE)cache.delete(cache.keys().next().value);return null;}
        throw new Error("US_PROVIDER_FAILED");
      }
      const value=convert(json,now());
      {cache.set(key,{value,at:now()});if(cache.size>MAX_CACHE)cache.delete(cache.keys().next().value);}
      return value;
    })();
    pending.set(key,task);
    try{return await task;}finally{pending.delete(key);}
  }
  return async function marketQuotes(codes){
    const list=normalizeMarketCodes(codes,200),tw=list.filter(c=>TW_CODE.test(c)),us=list.filter(c=>US_CODE.test(c));
    if(!us.length)return fetchTw(tw);
    const quotes={},missing=[],failed=[];
    let fx=null;
    const twWork=tw.length?Promise.resolve().then(()=>fetchTw(tw)).then(r=>{Object.assign(quotes,r.quotes);missing.push(...(r.missing||[]));failed.push(...(r.failed||[]));},()=>failed.push(...tw)):Promise.resolve();
    if(!apiKey){failed.push(...us);await twWork;return {quotes,missing,failed,fetchedAt:new Date(now()).toISOString(),source:"mixed-market"};}
    const fxWork=get("/exchange_rate","USD/TWD",normalizeUsdTwd).then(v=>{fx=v;},()=>{});
    // Bound per-call upstream work and concurrent requests, even for large cloud holdings reports.
    const cached=us.filter(code=>recent("/quote:"+code.slice(3)));
    const uncached=us.filter(code=>!recent("/quote:"+code.slice(3)));
    const jobs=[...cached,...uncached.slice(0,10)];failed.push(...uncached.slice(10));
    let next=0;
    await Promise.all(Array.from({length:Math.min(4,jobs.length)},async()=>{
      while(next<jobs.length){
        const code=jobs[next++];
        try{const quote=await get("/quote",code.slice(3),(row,time)=>normalizeUsQuote(code,row,time));
          if(quote)quotes[code]=quote;else missing.push(code);
        }catch{failed.push(code);}
      }
    }));
    await Promise.all([twWork,fxWork]);
    for(const code of us)if(quotes[code])quotes[code]={...quotes[code],fx};
    return {quotes,missing,failed,fetchedAt:new Date(now()).toISOString(),source:"mixed-market"};
  };
}
// Production refresh from the assistant does not depend on a vendor credentials path.
let automatic=createAutomaticMarketQuotes();
export function configureAutomaticQuotes(options){automatic=createAutomaticMarketQuotes(options)}
export const defaultMarketQuotes=codes=>automatic(codes);
