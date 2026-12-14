import {hasDecimalPlaces} from "../lizhi-finance-site-mcp/finance-holdings-write-contract.mjs";
// Read-only holdings tools shared by the ChatGPT finance MCPs (OAuth plugin and private Site).
// Owner-scoped reads only (every query filters the verified owner); no writes, no trading.
import {summarize,computeHolding,normalizeFees,DEFAULT_FEES} from "./finance-holdings-math.mjs";
import {defaultMarketQuotes,normalizeMarketCodes,HOLDING_CODE} from "../lizhi-finance-quotes/overseas-quotes.mjs";

const CODE_RE=HOLDING_CODE;
const MAX_ROWS=200;
const TAX=new Set(["auto","stock","etf","exempt"]);
export const HOLDINGS_NOTICE="報價來自臺灣證券交易所基本市況報導（公開資訊，可能延遲數秒）。未實現損益已扣除估算的賣出手續費（0.1425% × 本人設定折數，最低手續費依設定）與證交稅（依每檔證交稅類別；「自動」為依代號推定）。估算值不等於實際成交費用，僅供記錄參考，不構成投資建議。";

const undefinedColumn=err=>err?.code==="42703"||/column .* does not exist/i.test(String(err?.message||""));
const missingTable=err=>err?.code==="42P01"||err?.code==="PGRST205"||/does not exist|schema cache/i.test(String(err?.message||""));

export async function readOwnerHoldings(admin,uid){
  if(!admin||typeof uid!=="string"||!uid)throw new Error("HOLDINGS_OWNER_REQUIRED");
  const query=fields=>admin.from("lizhi_finance_holdings").select(fields)
    .eq("user_id",uid).is("deleted_at",null).order("code",{ascending:true}).limit(MAX_ROWS+1);
  let {data,error}=await query("id,code,name,shares,avg_cost,tax_category,version,fee_schedule,updated_at");
  if(error&&undefinedColumn(error))({data,error}=await query("id,code,name,shares,avg_cost,tax_category,version,updated_at"));
  // Before the P1 versioning migration the tax column does not exist yet: read v1 columns.
  if(error&&undefinedColumn(error))({data,error}=await query("id,code,name,shares,avg_cost,updated_at"));
  if(error)throw new Error("HOLDINGS_CLOUD_READ_FAILED");
  const rows=data||[];
  if(rows.length>MAX_ROWS)throw new Error("HOLDINGS_ROW_LIMIT_EXCEEDED");
  return rows.map(row=>{
    const shares=Number(row.shares),avgCost=Number(row.avg_cost),taxCategory=row.tax_category??"auto";
    if(!CODE_RE.test(String(row.code))||!Number.isFinite(shares)||shares<=0||!hasDecimalPlaces(shares,6)||(!String(row.code).startsWith("US:")&&!Number.isSafeInteger(shares))||!(avgCost>0)||!TAX.has(taxCategory))throw new Error("INVALID_HOLDING_DATA");
    return {id:String(row.id),code:String(row.code),name:String(row.name||"").slice(0,40),shares,avgCost,taxCategory,feeSchedule:row.fee_schedule??null,version:Number.isSafeInteger(Number(row.version))&&Number(row.version)>=1?Number(row.version):null,updatedAt:row.updated_at};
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

async function savedUsQuotes(admin,uid,holdings){
  if(!holdings.some(h=>h.code.startsWith("US:")))return {};
  const rows=await admin.from("lizhi_finance_us_valuations").select("user_id,holding_id,holding_version,code,price_usd,usd_twd,stock_as_of,fx_as_of,provider,stock_url,fx_url,saved_at")
    .eq("user_id",uid).order("holding_id",{ascending:true}).limit(MAX_ROWS);
  if(rows.error){
    if(missingTable(rows.error))return {}; // Backward-compatible v0.1 candidate / migration not present.
    throw new Error("HOLDINGS_CLOUD_READ_FAILED");
  }
  if(!Array.isArray(rows.data)||rows.data.some(r=>r?.user_id!==uid))throw new Error("HOLDINGS_CLOUD_READ_FAILED");
  const byId=new Map(holdings.map(h=>[h.id,h]));
  return Object.fromEntries(rows.data.filter(r=>{
    const h=byId.get(r.holding_id);
    return h?.code===r.code&&h.code.startsWith("US:")&&h.version===Number(r.holding_version)&&r.provider==="assistant-public-sources";
  }).map(r=>["holding:"+r.holding_id,{code:r.code,currency:"USD",price:Number(r.price_usd),quotedAt:r.stock_as_of,
    savedAt:r.saved_at,stockUrl:r.stock_url,fx:{pair:"USD/TWD",rate:Number(r.usd_twd),at:r.fx_as_of,source:"bank-of-taiwan",url:r.fx_url}}]));
}
export async function holdingsReport({admin,uid,fetchQuotesImpl=defaultMarketQuotes,market="all"}){
  const holdings=(await readOwnerHoldings(admin,uid)).filter(h=>market==="all"||(h.code.startsWith("HK:")?"HK":h.code.startsWith("US:")?"US":"TW")===market);
  const latest=holdings.reduce((t,h)=>!t||h.updatedAt>t?h.updatedAt:t,null);
  if(!holdings.length)return {holdings:[],totals:null,quote_status:"no_holdings",latest_holding_updated_at:null,notice:"雲端沒有持股紀錄（可能尚未在理財管家登錄或同步）。"};
  const {fees,source:feeSource}=await readOwnerFees(admin,uid);
  const codes=[...new Set(holdings.map(h=>h.code))];
  let quotes={},failed=[],quoteStatus="ok",fetchedAt=null;
  try{const result=await fetchQuotesImpl(codes);quotes=result.quotes||{};failed=result.failed||[];fetchedAt=result.fetchedAt;}
  catch{quoteStatus="unavailable";failed=codes;}
  const saved=await savedUsQuotes(admin,uid,holdings);
  // Prefer new automatic quotes; a saved exact-version snapshot is fallback only.
  const fallback=Object.fromEntries(Object.entries(saved).filter(([k,q])=>!computeHolding(holdings.find(h=>"holding:"+h.id===k),quotes[q.code],fees).hasQuote||quotes[q.code]?.stale).map(([k,q])=>[k,{...q,stale:true}]));
  const s=summarize(holdings,{...quotes,...fallback},fees);
  if(s.pricedCount===s.count&&!s.partial)quoteStatus="ok";
  else if(quoteStatus==="ok"||s.pricedCount>0)quoteStatus="partial";
  const hasUS=holdings.some(h=>h.code.startsWith("US:")),hasHK=holdings.some(h=>h.code.startsWith("HK:")),nonePriced=(hasUS||hasHK)&&!s.pricedCount;
  const fxMissing=[...new Set(s.rows.filter(r=>["usd_twd_missing","hkd_twd_missing"].includes(r.missingReason)).map(r=>r.code))];
  return {
    holdings:s.rows.sort((a,b)=>(b.marketValue||0)-(a.marketValue||0)).map(r=>({id:r.id,version:holdings.find(h=>h.id===r.id)?.version??null,registered_name:holdings.find(h=>h.id===r.id)?.name??"",tax_category:r.taxCategory,code:r.code,name:r.name,etf:r.etf,tax_class:r.taxClass,tax_basis:r.taxBasis,shares:r.shares,avg_cost:r.avgCost,cost:r.cost,
      ...(r.currency?{currency:r.currency,exchange:r.exchange??null,summary_currency:"TWD",valuation_saved_at:r.savedAt??null,stock_source_url:r.stockUrl??null,native_cost:r.nativeCost,native_market_value:r.nativeMarketValue??null,native_unrealized:r.nativeUnrealized??null,native_sell_fee:r.nativeSellFee??null,native_net_unrealized:r.nativeNetUnrealized??null,net_unrealized:r.netUnrealized??null,fees_known:r.feesKnown,fee_schedule:r.feeSchedule??null,unrealized_basis:r.unrealizedBasis,stale:r.stale===true,valuation_basis:r.valuationBasis,current_market_value:r.currentMarketValue,...(r.currency==="HKD"?{hkd_twd:r.fx??null}:{usd_twd:r.fx??null})}:{}),
      ...(r.hasQuote?{price:r.price,price_source:r.priceSource,prev_close:r.prevClose,market:r.market,quoted_at:r.quotedAt,market_value:r.marketValue,est_sell_fee:r.sellFee,est_sell_tax:r.sellTax,
        unrealized:r.unrealized,unrealized_pct:r.unrealizedPct,day_change:r.dayChange,day_change_pct:r.dayChangePct,weight_pct:r.weight,known_weight_pct:r.knownWeightPct,weight_basis:r.weightBasis}:{price:r.currency?r.price??null:null,quote_missing_reason:r.missingReason??(failed.includes(r.code)?"quote_service_failed":"not_found")})})),
    totals:{count:s.count,priced_count:s.pricedCount,cost:nonePriced?null:s.pricedCost,market_value:nonePriced?null:s.marketValue,unrealized:nonePriced?null:s.unrealized,unrealized_pct:nonePriced?null:s.unrealizedPct,
      day_change:s.dayChangeCount?s.dayChange:null,day_change_pct:s.dayChangeCount?s.dayChangePct:null,day_change_count:s.dayChangeCount,
      partial_valuation:s.partial,complete_market_value:s.completeMarketValue,stale_count:s.staleCount,fees_unknown_count:s.feesUnknownCount,unrealized_basis:s.unrealizedBasis,net_value:s.netValue,missing_quotes:s.missing},
    quote_coverage:{requested:codes.length,priced:new Set(s.rows.filter(r=>r.hasQuote&&!(r.currency==="HKD"&&r.stale)).map(r=>r.code)).size,failed,not_found:s.missing.filter(c=>!failed.includes(c)&&!fxMissing.includes(c)),...(fxMissing.length?{missing_fx:fxMissing}:{})},
    fees:{fee_rate:fees.feeRate,fee_discount:fees.feeDiscount,min_fee:fees.minFee,source:feeSource},
    quote_status:quoteStatus,quotes_fetched_at:fetchedAt,latest_holding_updated_at:latest,currency:"TWD",notice:HOLDINGS_NOTICE+(hasUS?" 美股金額以 USD/TWD 參考匯率估算；美股費用依每檔本人券商設定估算；未設定者為稅費前損益，非歷史匯兌損益。":"")+(hasHK?" 港股限港幣櫃台，以 HKD/TWD 參考匯率估算並呈現稅費前損益；不得與其他幣別混算。":"")
  };
}

export async function quotesReport(codes,{fetchQuotesImpl=defaultMarketQuotes}={}){
  const list=normalizeMarketCodes(codes);
  if(list.length>10)throw new Error("TOO_MANY_CODES");
  const result=await fetchQuotesImpl(list);
  return {quotes:list.filter(c=>result.quotes[c]).map(c=>result.quotes[c]),missing:result.missing,failed:result.failed||[],upstream_errors:result.upstreamErrors||{},fetched_at:result.fetchedAt,source:list.some(c=>/^(?:US|HK):/.test(c))?"mixed-market":"twse-mis",
    notice:list.some(c=>/^(?:US|HK):/.test(c))?"海外股與 USD/TWD、HKD/TWD 自動取得最新可用公開行情，可能延遲；顯示來源及時間。失敗保留舊值並標示過期，不是成交或銀行匯率。":"臺灣證券交易所公開即時報價，可能延遲數秒；非交易時段為最後成交或昨收。不構成投資建議。"};
}
