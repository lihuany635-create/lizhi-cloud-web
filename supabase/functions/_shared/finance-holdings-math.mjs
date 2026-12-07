// ESM mirror of finance/holdings/holdings-domain.js P/L math for Edge Functions.
// tests/finance-holdings-mcp.test.mjs asserts both produce identical summaries — change them together.
export const DEFAULT_FEES=Object.freeze({feeRate:0.001425,feeDiscount:1,minFee:20,stockTaxRate:0.003,etfTaxRate:0.001});
const round=(value,digits=0)=>{const f=10**digits;return Math.round((value+Number.EPSILON)*f)/f;};
export const isEtf=code=>/^00/.test(String(code||""));
export const TAX_CATEGORIES=Object.freeze(["auto","stock","etf","exempt"]);
export function taxRule(code,category="auto",fees=DEFAULT_FEES){
  const c=TAX_CATEGORIES.includes(category)?category:"auto";
  const resolved=c==="auto"?(isEtf(code)?"etf":"stock"):c;
  const rate=resolved==="exempt"?0:resolved==="etf"?fees.etfTaxRate:fees.stockTaxRate;
  return {category:c,resolved,rate,basis:c==="auto"?"estimated_from_code":"owner_set"};
}
export function normalizeFees(input={}){
  const fees={...DEFAULT_FEES};
  for(const key of Object.keys(DEFAULT_FEES)){const value=Number(input[key]);if(input[key]!=null&&input[key]!==""&&Number.isFinite(value)&&value>=0)fees[key]=value;}
  if(fees.feeDiscount>1)fees.feeDiscount=1;
  return Object.freeze(fees);
}

export function sellCosts(code,shares,price,fees=DEFAULT_FEES,taxCategory="auto"){
  const gross=shares*price;
  const fee=gross>0?Math.max(fees.minFee,Math.floor(gross*fees.feeRate*fees.feeDiscount)):0;
  const tax=Math.floor(gross*taxRule(code,taxCategory,fees).rate);
  return {fee,tax};
}

export function computeHolding(holding,quote,fees=DEFAULT_FEES,now=Date.now()){
  if(holding.code.startsWith("US:")){
    const nativeCost=round(holding.shares*holding.avgCost,4);
    const base={id:holding.id,code:holding.code,name:quote?.name||holding.name||holding.code,shares:holding.shares,avgCost:holding.avgCost,
      currency:"USD",nativeCost,cost:null,etf:false,taxCategory:holding.taxCategory||"auto",taxClass:null,taxBasis:"not_estimated",market:"us",...(quote?.savedAt?{savedAt:quote.savedAt,stockUrl:quote.stockUrl??null}:{})};
    const fresh=(iso,days=5)=>{const t=Date.parse(iso??"");return Number.isFinite(t)&&t<=now+300000&&now-t<=days*86400000;};
    if(quote?.currency!=="USD"||!Number.isFinite(quote.price)||quote.price<=0||!fresh(quote.quotedAt))
      return {...base,hasQuote:false,missingReason:"us_quote_missing"};
    const nativeMarketValue=round(holding.shares*quote.price,2),nativeUnrealized=round(nativeMarketValue-nativeCost,2);
    const native={...base,price:quote.price,exchange:quote.exchange??null,priceSource:"us_reference",quotedAt:quote.quotedAt,nativeMarketValue,nativeUnrealized};
    const fx=quote.fx;
    if(fx?.pair!=="USD/TWD"||typeof fx.rate!=="number"||!Number.isFinite(fx.rate)||fx.rate<10||fx.rate>100||(quote.savedAt?fx.source!=="bank-of-taiwan":fx.source!=="twelve-data")||!fresh(fx.at,quote.savedAt?3:5))
      return {...native,hasQuote:false,missingReason:"usd_twd_missing"};
    const marketValue=round(holding.shares*quote.price*fx.rate),cost=round(nativeCost*fx.rate),unrealized=marketValue-cost;
    return {...native,fx,cost,marketValue,netValue:marketValue,unrealized,unrealizedPct:round(nativeUnrealized/nativeCost*100,2),
      sellFee:null,sellTax:null,prevClose:null,dayChange:null,dayChangePct:null,hasQuote:true};
  }

  const cost=round(holding.shares*holding.avgCost);
  const rule=taxRule(holding.code,holding.taxCategory,fees);
  const base={id:holding.id,code:holding.code,name:quote?.name||holding.name||holding.code,shares:holding.shares,avgCost:holding.avgCost,cost,etf:rule.resolved==="etf",
    taxCategory:rule.category,taxClass:rule.resolved,taxBasis:rule.basis};
  if(!quote||!(quote.price>0))return {...base,hasQuote:false};
  const price=quote.price,marketValue=round(holding.shares*price);
  const {fee,tax}=sellCosts(holding.code,holding.shares,price,fees,holding.taxCategory);
  const netValue=marketValue-fee-tax,unrealized=round(netValue-cost);
  const prev=quote.prevClose>0?quote.prevClose:null;
  return {...base,hasQuote:true,price,priceSource:quote.priceSource||"last",prevClose:prev,quotedAt:quote.quotedAt||null,market:quote.market||null,
    marketValue,sellFee:fee,sellTax:tax,netValue,unrealized,unrealizedPct:cost>0?round(unrealized/cost*100,2):0,
    dayChange:prev?round((price-prev)*holding.shares):null,dayChangePct:prev?round((price-prev)/prev*100,2):null};
}

export function summarize(holdings,quotes={},fees=DEFAULT_FEES,now=Date.now()){
  const rows=holdings.map(h=>computeHolding(h,quotes["holding:"+h.id]||quotes[h.code],fees,now));
  const priced=rows.filter(r=>r.hasQuote);
  const sum=(list,key)=>round(list.reduce((t,r)=>t+(r[key]||0),0));
  const marketValue=sum(priced,"marketValue"),pricedCost=sum(priced,"cost");
  const withWeight=rows.map(r=>({...r,weight:r.hasQuote&&marketValue>0?round(r.marketValue/marketValue*100,2):null}));
  const unrealized=sum(priced,"unrealized");
  const dayKnown=priced.filter(r=>r.dayChange!=null),dayChange=sum(dayKnown,"dayChange");
  const prevValue=sum(dayKnown,"marketValue")-dayChange;
  const missing=rows.filter(r=>!r.hasQuote).map(r=>r.code);
  return {rows:withWeight,count:rows.length,pricedCount:priced.length,missing,partial:missing.length>0,
    dayChangeCount:dayKnown.length,dayChangePartial:dayKnown.length<priced.length,
    totalCost:sum(rows,"cost"),pricedCost,marketValue,netValue:sum(priced,"netValue"),
    unrealized,unrealizedPct:pricedCost>0?round(unrealized/pricedCost*100,2):0,
    dayChange,dayChangePct:prevValue>0?round(dayChange/prevValue*100,2):0};
}
