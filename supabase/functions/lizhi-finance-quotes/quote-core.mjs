// Taiwan stock quote proxy core (TWSE MIS public endpoint).
// Pure + injectable so node:test can exercise it without Deno or network.
// Read-only: no ledger access, no writes, no trading. Owner-only, fail closed.

export const QUOTE_LIMIT=30;
export const CODE_RE=/^[0-9]{4,6}[A-Z]?$/;
export const ALLOWED_ORIGINS=Object.freeze([
  "https://lihuany635-create.github.io",
  "http://127.0.0.1:4180",
  "http://localhost:4180"
]);
const MIS_URL="https://mis.twse.com.tw/stock/api/getStockInfo.jsp";
const BASE_HEAD={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};

export class QuoteError extends Error{
  constructor(status,code){super(code);this.name="QuoteError";this.status=status;this.code=code;}
}

export function normalizeCodes(input){
  if(!Array.isArray(input)||!input.length)throw new QuoteError(400,"CODES_REQUIRED");
  const codes=[...new Set(input.map(value=>String(value??"").trim().toUpperCase()))];
  if(codes.length>QUOTE_LIMIT)throw new QuoteError(400,"TOO_MANY_CODES");
  for(const code of codes)if(!CODE_RE.test(code))throw new QuoteError(400,"INVALID_CODE");
  return codes;
}

const num=value=>{const n=Number(value);return value!==""&&value!=null&&value!=="-"&&Number.isFinite(n)&&n>0?n:null;};
const firstLevel=value=>num(String(value||"").split("_")[0]);

// MIS fields: c code, n name, z last trade, y prev close, b/a best bid/ask ladders,
// o/h/l open/high/low, ex tse|otc, tlong epoch ms, d yyyymmdd, t hh:mm:ss.
export function parseMisRow(row){
  const code=String(row?.c||"").trim();
  if(!code)return null;
  const last=num(row.z),bid=firstLevel(row.b),ask=firstLevel(row.a),prevClose=num(row.y);
  let price=last,priceSource="last";
  if(price==null&&bid!=null&&ask!=null){price=Math.round((bid+ask)/2*10000)/10000;priceSource="mid";}
  else if(price==null&&bid!=null){price=bid;priceSource="bid";}
  else if(price==null&&ask!=null){price=ask;priceSource="ask";}
  else if(price==null&&prevClose!=null){price=prevClose;priceSource="prev_close";}
  if(price==null)return null;
  const tlong=Number(row.tlong);
  return Object.freeze({
    code,name:String(row.n||"").slice(0,40),market:row.ex==="otc"?"otc":"tse",
    price,priceSource,prevClose,open:num(row.o),high:num(row.h),low:num(row.l),
    volume:Number.isFinite(Number(row.v))?Number(row.v):null,
    quotedAt:Number.isFinite(tlong)&&tlong>0?new Date(tlong).toISOString():null
  });
}

export function misQueryUrl(codes){
  // Each code is queried on both boards; only the board that lists it answers with a row.
  const channels=codes.flatMap(code=>[`tse_${code.toLowerCase()}.tw`,`otc_${code.toLowerCase()}.tw`]);
  return `${MIS_URL}?ex_ch=${encodeURIComponent(channels.join("|"))}&json=1&delay=0&_=${Date.now()}`;
}

export const BATCH_SIZE=15;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// One MIS request for a small batch (both boards per code keeps the URL short).
async function fetchBatch(codes,{fetchImpl,timeoutMs}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  let body;
  try{
    const response=await fetchImpl(misQueryUrl(codes),{headers:{accept:"application/json","user-agent":"Mozilla/5.0 (compatible; lizhi-finance-quotes)"},redirect:"error",signal:controller.signal});
    if(!response.ok)throw new QuoteError(502,"UPSTREAM_HTTP_"+response.status);
    body=await response.json();
  }catch(error){
    if(error instanceof QuoteError)throw error;
    throw new QuoteError(502,controller.signal.aborted?"UPSTREAM_TIMEOUT":"UPSTREAM_UNAVAILABLE");
  }finally{clearTimeout(timer);}
  const wanted=new Set(codes),quotes={};
  for(const row of Array.isArray(body?.msgArray)?body.msgArray:[]){
    const quote=parseMisRow(row);
    if(quote&&wanted.has(quote.code)&&!quotes[quote.code])quotes[quote.code]=quote;
  }
  return quotes;
}

// Batched, sequential (polite to MIS), one retry with backoff per batch. A batch that still fails
// is reported in `failed` (never silently treated as "no such stock" or as price 0).
// Throws only when every batch failed.
export async function fetchQuotes(codes,{fetchImpl=fetch,timeoutMs=8000,batchSize=BATCH_SIZE,retries=1,backoffMs=400,sleep=pause}={}){
  const quotes={},failed=[];let lastError=null,okBatches=0;
  for(let i=0;i<codes.length;i+=batchSize){
    const batch=codes.slice(i,i+batchSize);
    for(let attempt=0;;attempt++){
      try{Object.assign(quotes,await fetchBatch(batch,{fetchImpl,timeoutMs}));okBatches++;break;}
      catch(error){
        lastError=error;
        if(attempt>=retries){failed.push(...batch);break;}
        await sleep(backoffMs*(attempt+1));
      }
    }
  }
  if(codes.length&&!okBatches)throw lastError||new QuoteError(502,"UPSTREAM_UNAVAILABLE");
  const failedSet=new Set(failed);
  return Object.freeze({quotes,missing:codes.filter(code=>!quotes[code]&&!failedSet.has(code)),failed,
    fetchedAt:new Date().toISOString(),source:"twse-mis"});
}

function corsHeaders(origin){
  return ALLOWED_ORIGINS.includes(origin)?{"Access-Control-Allow-Origin":origin,"Vary":"Origin"}:{};
}
const respond=(body,status,origin,extra={})=>Response.json(body,{status,headers:{...BASE_HEAD,...corsHeaders(origin),...extra}});

// verifyUser(token) -> {id, allowed} or throws. Access requires the DB allowlist (lizhi_web_is_allowed:
// owner email, no third-party OAuth client) and, when LIZHI_FINANCE_QUOTES_OWNER_UID is set, that exact UID.
export async function handleQuoteRequest(request,{ownerUid,verifyUser,fetchImpl=fetch,cache=new Map(),now=()=>Date.now(),normalize=normalizeCodes,fetchMarketQuotes=/** @type {null | ((codes: string[]) => Promise<{quotes: Record<string, unknown>, missing: string[], failed: string[], fetchedAt: string, source: string}>)} */ (null)}){
  const origin=request.headers.get("origin")||"";
  if(origin&&!ALLOWED_ORIGINS.includes(origin))return respond({ok:false,error:{code:"ORIGIN_NOT_ALLOWED"}},403,"");
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers:{...corsHeaders(origin),"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Max-Age":"600"}});
  if(request.method!=="POST")return respond({ok:false,error:{code:"METHOD_NOT_ALLOWED"}},405,origin);
  const match=/^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization")||"");
  if(!match)return respond({ok:false,error:{code:"AUTH_REQUIRED"}},401,origin);
  let user;
  try{user=await verifyUser(match[1]);}catch{return respond({ok:false,error:{code:"AUTH_INVALID"}},401,origin);}
  if(!user?.id||user.allowed!==true||(ownerUid&&user.id!==ownerUid))return respond({ok:false,error:{code:"USER_NOT_ALLOWED"}},403,origin);
  try{
    const text=await request.text();
    if(text.length>4096)throw new QuoteError(413,"BODY_TOO_LARGE");
    let body;try{body=JSON.parse(text);}catch{throw new QuoteError(400,"INVALID_JSON");}
    const codes=normalize(body?.codes);
    // Short shared cache: MIS refreshes every ~5s and rate-limits aggressive callers.
    const key=codes.slice().sort().join(","),hit=cache.get(key);
    if(hit&&now()-hit.at<10000)return respond({ok:true,...hit.value,cached:true},200,origin);
    const value=await (fetchMarketQuotes?fetchMarketQuotes(codes):fetchQuotes(codes,{fetchImpl}));
    // Never cache a partial result: a failed batch should be retried on the next refresh.
    if(!value.failed.length&&Object.values(value.quotes).every(q=>q.currency!=="USD"||q.fx))cache.set(key,{at:now(),value});
    if(cache.size>200)cache.delete(cache.keys().next().value);
    return respond({ok:true,...value,cached:false},200,origin);
  }catch(error){
    const status=error instanceof QuoteError?error.status:500,code=error instanceof QuoteError?error.code:"INTERNAL_ERROR";
    return respond({ok:false,error:{code}},status,origin);
  }
}
