// No vendor credentials and no outbound I/O. The user's AI verifies the public evidence before this call.
import {validateUsValuation} from "./finance-us-valuation-contract.mjs";
const TABLE="lizhi_finance_us_valuations";
const FIELDS="holding_id,holding_version,code,shares,price_usd,usd_twd,stock_as_of,fx_as_of,provider,stock_url,fx_url,fx_spot_buy,fx_spot_sell,saved_at,market_value_twd";
const fail=code=>Object.assign(new Error(code),{code});
const time=x=>x instanceof Date?x.getTime():Date.parse(x??"");
const sameRow=(a,b)=>a&&b&&a.holding_id===b.holding_id&&Number(a.holding_version)===Number(b.holding_version)
 &&["code","provider","stock_url","fx_url"].every(k=>a[k]===b[k])
 &&["shares","price_usd","usd_twd","fx_spot_buy","fx_spot_sell","market_value_twd"].every(k=>Number(a[k])===Number(b[k]))
 &&["stock_as_of","fx_as_of","saved_at"].every(k=>Number.isFinite(time(a[k]))&&time(a[k])===time(b[k]));
const SAFE=new Set(["VALUATION_INVALID_MARKET_DATA","VALUATION_STALE_OR_CONFLICT","VALUATION_HOLDING_CHANGED","VALUATION_HOLDING_NOT_FOUND"]);
export async function executeUsValuation({db,owner,now=Date.now},input){
 const checked=validateUsValuation(input);if(!checked.ok)throw fail(checked.code);
 const {holding_id:id,expected_version:version,stock,fx}=checked.args;
 const t=now(),validTime=(s,maxAge)=>Number.isFinite(time(s))&&time(s)<=t+300_000&&t-time(s)<=maxAge;
 if(!validTime(stock.as_of,5*86400_000))throw fail("VALUATION_STOCK_UNAVAILABLE");
 if(!validTime(fx.as_of,3*86400_000))throw fail("VALUATION_FX_UNAVAILABLE");
 const w=await db.rpc("lizhi_finance_save_us_valuation",{p_owner:owner,p_holding_id:id,p_expected_version:version,p_code:stock.code,
   p_price:stock.price_usd,p_fx_buy:fx.spot_buy,p_fx_sell:fx.spot_sell,p_stock_at:stock.as_of,p_fx_at:fx.as_of,p_stock_url:stock.url,p_fx_url:fx.url});
 if(w.error)throw fail(SAFE.has(w.error.message)?w.error.message:"VALUATION_WRITE_UNCONFIRMED");
 const verify=await db.from(TABLE).select(FIELDS).eq("user_id",owner).eq("holding_id",id).eq("holding_version",version).maybeSingle();
 if(verify.error||!sameRow(w.data,verify.data))throw fail("VALUATION_READBACK_UNCONFIRMED");
 const v=verify.data;
 return {valuation:Object.fromEntries(FIELDS.split(",").map(k=>[k,v[k]])),read_back_verified:true,
  provenance:"assistant_observed_public_reference",holding_changed:false,ledger_changed:false,currency:"TWD",fx_pair:"USD/TWD",
  notice:"依 AI 查得的來源與時間保存參考估值；匯率是臺銀美元即期買賣中間價，不是成交價。"};
}
