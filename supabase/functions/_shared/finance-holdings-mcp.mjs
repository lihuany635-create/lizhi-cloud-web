// Read-only holdings tools for the ChatGPT finance MCP. Owner-scoped reads only; no writes, no trading.
import {summarize} from "./finance-holdings-math.mjs";
import {fetchQuotes,normalizeCodes} from "../lizhi-finance-quotes/quote-core.mjs";

const CODE_RE=/^[0-9]{4,6}[A-Z]?$/;
const MAX_ROWS=200;
export const HOLDINGS_NOTICE="報價來自臺灣證券交易所基本市況報導（公開資訊，可能延遲數秒）。未實現損益已扣除賣出手續費（0.1425%、無折扣、最低 20 元）與證交稅（股票 0.3%、00 開頭 ETF 0.1%）估算。僅供記錄參考，不構成投資建議。";

export async function readOwnerHoldings(admin,uid){
  if(!admin||typeof uid!=="string"||!uid)throw new Error("HOLDINGS_OWNER_REQUIRED");
  const {data,error}=await admin.from("lizhi_finance_holdings")
    .select("id,code,name,shares,avg_cost,updated_at")
    .eq("user_id",uid)
    .is("deleted_at",null)
    .order("code",{ascending:true})
    .limit(MAX_ROWS+1);
  if(error)throw new Error("HOLDINGS_CLOUD_READ_FAILED");
  const rows=data||[];
  if(rows.length>MAX_ROWS)throw new Error("HOLDINGS_ROW_LIMIT_EXCEEDED");
  return rows.map(row=>{
    const shares=Number(row.shares),avgCost=Number(row.avg_cost);
    if(!CODE_RE.test(String(row.code))||!Number.isSafeInteger(shares)||shares<=0||!(avgCost>0))throw new Error("INVALID_HOLDING_DATA");
    return {id:String(row.id),code:String(row.code),name:String(row.name||"").slice(0,40),shares,avgCost,updatedAt:row.updated_at};
  });
}

export async function holdingsReport({admin,uid,fetchQuotesImpl=fetchQuotes}){
  const holdings=await readOwnerHoldings(admin,uid);
  const latest=holdings.reduce((t,h)=>!t||h.updatedAt>t?h.updatedAt:t,null);
  if(!holdings.length)return {holdings:[],totals:null,quote_status:"no_holdings",latest_holding_updated_at:null,notice:"雲端沒有持股紀錄（可能尚未在理財管家登錄或同步）。"};
  let quotes={},quoteStatus="ok",fetchedAt=null;
  try{const result=await fetchQuotesImpl([...new Set(holdings.map(h=>h.code))].slice(0,30));quotes=result.quotes;fetchedAt=result.fetchedAt;}
  catch{quoteStatus="unavailable";}
  const s=summarize(holdings,quotes);
  return {
    holdings:s.rows.sort((a,b)=>(b.marketValue||0)-(a.marketValue||0)).map(r=>({code:r.code,name:r.name,etf:r.etf,shares:r.shares,avg_cost:r.avgCost,cost:r.cost,
      ...(r.hasQuote?{price:r.price,price_source:r.priceSource,prev_close:r.prevClose,market:r.market,quoted_at:r.quotedAt,market_value:r.marketValue,est_sell_fee:r.sellFee,est_sell_tax:r.sellTax,
        unrealized:r.unrealized,unrealized_pct:r.unrealizedPct,day_change:r.dayChange,day_change_pct:r.dayChangePct,weight_pct:r.weight}:{price:null})})),
    totals:{count:s.count,priced_count:s.pricedCount,cost:s.pricedCost,market_value:s.marketValue,unrealized:s.unrealized,unrealized_pct:s.unrealizedPct,day_change:s.dayChange,day_change_pct:s.dayChangePct,missing_quotes:s.missing},
    quote_status:quoteStatus,quotes_fetched_at:fetchedAt,latest_holding_updated_at:latest,currency:"TWD",notice:HOLDINGS_NOTICE
  };
}

export async function quotesReport(codes,{fetchQuotesImpl=fetchQuotes}={}){
  const list=normalizeCodes(codes);
  if(list.length>10)throw new Error("TOO_MANY_CODES");
  const result=await fetchQuotesImpl(list);
  return {quotes:list.filter(c=>result.quotes[c]).map(c=>result.quotes[c]),missing:result.missing,fetched_at:result.fetchedAt,source:"twse-mis",
    notice:"臺灣證券交易所公開即時報價，可能延遲數秒；非交易時段為最後成交或昨收。不構成投資建議。"};
}
