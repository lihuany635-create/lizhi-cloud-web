// Read-only holdings tools shared by the ChatGPT finance MCPs (OAuth plugin and private Site).
// Owner-scoped reads only (every query filters the verified owner); no writes, no trading.
import {summarize,normalizeFees,DEFAULT_FEES} from "./finance-holdings-math.mjs";
import {fetchQuotes,normalizeCodes} from "../lizhi-finance-quotes/quote-core.mjs";

const CODE_RE=/^[0-9]{4,6}[A-Z]?$/;
const MAX_ROWS=200;
const TAX=new Set(["auto","stock","etf","exempt"]);
export const HOLDINGS_NOTICE="報價來自臺灣證券交易所基本市況報導（公開資訊，可能延遲數秒）。未實現損益已扣除估算的賣出手續費（0.1425% × 本人設定折數，最低手續費依設定）與證交稅（依每檔證交稅類別；「自動」為依代號推定）。估算值不等於實際成交費用，僅供記錄參考，不構成投資建議。";

const undefinedColumn=err=>err?.code==="42703"||/column .* does not exist/i.test(String(err?.message||""));
const missingTable=err=>err?.code==="42P01"||err?.code==="PGRST205"||/does not exist|schema cache/i.test(String(err?.message||""));

export async function readOwnerHoldings(admin,uid){
  if(!admin||typeof uid!=="string"||!uid)throw new Error("HOLDINGS_OWNER_REQUIRED");
  const query=fields=>admin.from("lizhi_finance_holdings").select(fields)
    .eq("user_id",uid).is("deleted_at",null).order("code",{ascending:true}).limit(MAX_ROWS+1);
  let {data,error}=await query("id,code,name,shares,avg_cost,tax_category,version,updated_at");
  // Before the P1 versioning migration the tax column does not exist yet: read v1 columns.
  if(error&&undefinedColumn(error))({data,error}=await query("id,code,name,shares,avg_cost,updated_at"));
  if(error)throw new Error("HOLDINGS_CLOUD_READ_FAILED");
  const rows=data||[];
  if(rows.length>MAX_ROWS)throw new Error("HOLDINGS_ROW_LIMIT_EXCEEDED");
  return rows.map(row=>{
    const shares=Number(row.shares),avgCost=Number(row.avg_cost),taxCategory=row.tax_category??"auto";
    if(!CODE_RE.test(String(row.code))||!Number.isSafeInteger(shares)||shares<=0||!(avgCost>0)||!TAX.has(taxCategory))throw new Error("INVALID_HOLDING_DATA");
    return {id:String(row.id),code:String(row.code),name:String(row.name||"").slice(0,40),shares,avgCost,taxCategory,version:Number.isSafeInteger(Number(row.version))&&Number(row.version)>=1?Number(row.version):null,updatedAt:row.updated_at};
  });
}

// The same fee settings the owner saved on the web page. Missing row/table → documented defaults.
export async function readOwnerFees(admin,uid){
  if(!admin||typeof uid!=="string"||!uid)throw new Error("HOLDINGS_OWNER_REQUIRED");
  const {data,error}=await admin.from("lizhi_finance_holdings_settings").select("user_id,fee_discount,min_fee,version")
    .eq("user_id",uid).maybeSingle();
  if(error){if(missingTable(error))return {fees:DEFAULT_FEES,source:"default"};throw new Error("HOLDINGS_SETTINGS_READ_FAILED");}
  if(!data)return {fees:DEFAULT_FEES,source:"default"};
  if(data.user_id!==uid)throw new Error("HOLDINGS_SETTINGS_OWNER_MISMATCH");
  return {fees:normalizeFees({feeDiscount:Number(data.fee_discount),minFee:Number(data.min_fee)}),source:"owner_settings",version:Number(data.version)};
}

export async function holdingsReport({admin,uid,fetchQuotesImpl=fetchQuotes}){
  const holdings=await readOwnerHoldings(admin,uid);
  const latest=holdings.reduce((t,h)=>!t||h.updatedAt>t?h.updatedAt:t,null);
  if(!holdings.length)return {holdings:[],totals:null,quote_status:"no_holdings",latest_holding_updated_at:null,notice:"雲端沒有持股紀錄（可能尚未在理財管家登錄或同步）。"};
  const {fees,source:feeSource}=await readOwnerFees(admin,uid);
  const codes=[...new Set(holdings.map(h=>h.code))];
  let quotes={},failed=[],quoteStatus="ok",fetchedAt=null;
  try{const result=await fetchQuotesImpl(codes);quotes=result.quotes||{};failed=result.failed||[];fetchedAt=result.fetchedAt;}
  catch{quoteStatus="unavailable";failed=codes;}
  const s=summarize(holdings,quotes,fees);
  if(quoteStatus==="ok"&&s.partial)quoteStatus="partial";
  return {
    holdings:s.rows.sort((a,b)=>(b.marketValue||0)-(a.marketValue||0)).map(r=>({id:r.id,version:holdings.find(h=>h.id===r.id)?.version??null,registered_name:holdings.find(h=>h.id===r.id)?.name??"",tax_category:r.taxCategory,code:r.code,name:r.name,etf:r.etf,tax_class:r.taxClass,tax_basis:r.taxBasis,shares:r.shares,avg_cost:r.avgCost,cost:r.cost,
      ...(r.hasQuote?{price:r.price,price_source:r.priceSource,prev_close:r.prevClose,market:r.market,quoted_at:r.quotedAt,market_value:r.marketValue,est_sell_fee:r.sellFee,est_sell_tax:r.sellTax,
        unrealized:r.unrealized,unrealized_pct:r.unrealizedPct,day_change:r.dayChange,day_change_pct:r.dayChangePct,weight_pct:r.weight}:{price:null,quote_missing_reason:failed.includes(r.code)?"quote_service_failed":"not_found"})})),
    totals:{count:s.count,priced_count:s.pricedCount,cost:s.pricedCost,market_value:s.marketValue,unrealized:s.unrealized,unrealized_pct:s.unrealizedPct,
      day_change:s.dayChangeCount?s.dayChange:null,day_change_pct:s.dayChangeCount?s.dayChangePct:null,day_change_count:s.dayChangeCount,
      partial_valuation:s.partial,missing_quotes:s.missing},
    quote_coverage:{requested:codes.length,priced:codes.length-new Set(s.missing).size,failed,not_found:s.missing.filter(c=>!failed.includes(c))},
    fees:{fee_rate:fees.feeRate,fee_discount:fees.feeDiscount,min_fee:fees.minFee,source:feeSource},
    quote_status:quoteStatus,quotes_fetched_at:fetchedAt,latest_holding_updated_at:latest,currency:"TWD",notice:HOLDINGS_NOTICE
  };
}

export async function quotesReport(codes,{fetchQuotesImpl=fetchQuotes}={}){
  const list=normalizeCodes(codes);
  if(list.length>10)throw new Error("TOO_MANY_CODES");
  const result=await fetchQuotesImpl(list);
  return {quotes:list.filter(c=>result.quotes[c]).map(c=>result.quotes[c]),missing:result.missing,failed:result.failed||[],fetched_at:result.fetchedAt,source:"twse-mis",
    notice:"臺灣證券交易所公開即時報價，可能延遲數秒；非交易時段為最後成交或昨收。不構成投資建議。"};
}
