// ESM mirror of finance/holdings/holdings-domain.js P/L math for Edge Functions.
// tests/finance-holdings-mcp.test.mjs asserts both produce identical summaries — change them together.
export const DEFAULT_FEES=Object.freeze({feeRate:0.001425,feeDiscount:1,minFee:20,stockTaxRate:0.003,etfTaxRate:0.001});
const round=(value,digits=0)=>{const f=10**digits;return Math.round((value+Number.EPSILON)*f)/f;};
export const isEtf=code=>/^00/.test(String(code||""));

export function sellCosts(code,shares,price,fees=DEFAULT_FEES){
  const gross=shares*price;
  const fee=gross>0?Math.max(fees.minFee,Math.floor(gross*fees.feeRate*fees.feeDiscount)):0;
  const tax=Math.floor(gross*(isEtf(code)?fees.etfTaxRate:fees.stockTaxRate));
  return {fee,tax};
}

export function computeHolding(holding,quote,fees=DEFAULT_FEES){
  const cost=round(holding.shares*holding.avgCost);
  const base={id:holding.id,code:holding.code,name:quote?.name||holding.name||holding.code,shares:holding.shares,avgCost:holding.avgCost,cost,etf:isEtf(holding.code)};
  if(!quote||!(quote.price>0))return {...base,hasQuote:false};
  const price=quote.price,marketValue=round(holding.shares*price);
  const {fee,tax}=sellCosts(holding.code,holding.shares,price,fees);
  const netValue=marketValue-fee-tax,unrealized=round(netValue-cost);
  const prev=quote.prevClose>0?quote.prevClose:null;
  return {...base,hasQuote:true,price,priceSource:quote.priceSource||"last",prevClose:prev,quotedAt:quote.quotedAt||null,market:quote.market||null,
    marketValue,sellFee:fee,sellTax:tax,netValue,unrealized,unrealizedPct:cost>0?round(unrealized/cost*100,2):0,
    dayChange:prev?round((price-prev)*holding.shares):0,dayChangePct:prev?round((price-prev)/prev*100,2):0};
}

export function summarize(holdings,quotes={},fees=DEFAULT_FEES){
  const rows=holdings.map(h=>computeHolding(h,quotes[h.code],fees));
  const priced=rows.filter(r=>r.hasQuote);
  const sum=(list,key)=>round(list.reduce((t,r)=>t+(r[key]||0),0));
  const marketValue=sum(priced,"marketValue"),pricedCost=sum(priced,"cost");
  const withWeight=rows.map(r=>({...r,weight:r.hasQuote&&marketValue>0?round(r.marketValue/marketValue*100,2):null}));
  const unrealized=sum(priced,"unrealized"),dayChange=sum(priced,"dayChange"),prevValue=marketValue-dayChange;
  return {rows:withWeight,count:rows.length,pricedCount:priced.length,missing:rows.filter(r=>!r.hasQuote).map(r=>r.code),
    totalCost:sum(rows,"cost"),pricedCost,marketValue,netValue:sum(priced,"netValue"),
    unrealized,unrealizedPct:pricedCost>0?round(unrealized/pricedCost*100,2):0,
    dayChange,dayChangePct:prevValue>0?round(dayChange/prevValue*100,2):0};
}
