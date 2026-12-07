import {createMarketQuotes,US_CODE} from "../lizhi-finance-quotes/overseas-quotes.mjs";
const TABLE="lizhi_finance_us_valuations";
const FIELDS="holding_id,holding_version,code,shares,price_usd,usd_twd,stock_as_of,fx_as_of,provider,saved_at,market_value_twd";
const fail=code=>Object.assign(new Error(code),{code});
const time=x=>x instanceof Date?x.getTime():Date.parse(x??"");
const sameRow=(a,b)=>a&&b&&a.holding_id===b.holding_id&&Number(a.holding_version)===Number(b.holding_version)
 &&a.code===b.code&&a.provider===b.provider
 &&["shares","price_usd","usd_twd","market_value_twd"].every(k=>Number(a[k])===Number(b[k]))
 &&["stock_as_of","fx_as_of","saved_at"].every(k=>Number.isFinite(time(a[k]))&&time(a[k])===time(b[k]));
const SAFE=new Set(["VALUATION_INVALID_MARKET_DATA","VALUATION_STALE_OR_CONFLICT","VALUATION_HOLDING_CHANGED","VALUATION_HOLDING_NOT_FOUND"]);
async function fetchFreshMarket(codes){
 // Per-command adapter instance: a fresh request for both the stock and FX, never the routine 15-minute cache.
 const apiKey=globalThis.Deno?.env?.get?.("LIZHI_FINANCE_US_TWELVE_DATA_API_KEY")||"";
 if(!apiKey)throw fail("VALUATION_FEED_NOT_CONFIGURED");
 return createMarketQuotes({apiKey})(codes);
}
export async function executeUsValuation({db,owner,fetchMarket=fetchFreshMarket,now=Date.now},args){
 const {holding_id:id,expected_version:version}=args;
 const result=await db.from("lizhi_finance_holdings").select("id,code,version")
   .eq("user_id",owner).eq("id",id).is("deleted_at",null).maybeSingle();
 if(result.error)throw fail("VALUATION_HOLDING_READ_FAILED");
 const h=result.data;
 if(!h||h.id!==id)throw fail("VALUATION_HOLDING_NOT_FOUND");
 if(!US_CODE.test(h.code))throw fail("VALUATION_US_HOLDING_REQUIRED");
 if(Number(h.version)!==version)throw fail("VALUATION_HOLDING_CHANGED");
 const quote=(await fetchMarket([h.code]))?.quotes?.[h.code],fx=quote?.fx;
 const t=now(),validTime=(s,maxAge)=>Number.isFinite(time(s))&&time(s)<=t+300_000&&t-time(s)<=maxAge;
 if(quote?.code!==h.code||quote.source!=="twelve-data"||quote.currency!=="USD"||!Number.isFinite(quote.price)||quote.price<=0
  ||!validTime(quote.quotedAt,5*86400_000))throw fail("VALUATION_STOCK_UNAVAILABLE");
 if(fx?.pair!=="USD/TWD"||fx.source!=="twelve-data"||!Number.isFinite(fx.rate)||fx.rate<10||fx.rate>100||!validTime(fx.at,3*86400_000))
  throw fail("VALUATION_FX_UNAVAILABLE");
 const w=await db.rpc("lizhi_finance_save_us_valuation",{p_owner:owner,p_holding_id:id,p_expected_version:version,p_code:h.code,
   p_price:quote.price,p_rate:fx.rate,p_stock_at:quote.quotedAt,p_fx_at:fx.at});
 if(w.error)throw fail(SAFE.has(w.error.message)?w.error.message:"VALUATION_WRITE_UNCONFIRMED");
 const verify=await db.from(TABLE).select(FIELDS).eq("user_id",owner).eq("holding_id",id).eq("holding_version",version).maybeSingle();
 if(verify.error||!sameRow(w.data,verify.data))throw fail("VALUATION_READBACK_UNCONFIRMED");
 const v=verify.data;
 return {valuation:Object.fromEntries(FIELDS.split(",").map(k=>[k,v[k]])),read_back_verified:true,
  holding_changed:false,ledger_changed:false,currency:"TWD",fx_pair:"USD/TWD",
  notice:"以查詢當下可取得的最新參考價估值，不是實際成交或換匯價；以所列報價時間為準。"};
}
