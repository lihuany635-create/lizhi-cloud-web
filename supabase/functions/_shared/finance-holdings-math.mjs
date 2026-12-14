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
  if(holding.code.startsWith("US:")||holding.code.startsWith("HK:")){
    const hk=holding.code.startsWith("HK:"),currency=hk?"HKD":"USD",market=hk?"hk":"us";
    const precise=v=>Number(v.toPrecision(15));
    const nativeCost=precise(holding.shares*holding.avgCost);
    const base={id:holding.id,code:holding.code,name:quote?.name||holding.name||holding.code,shares:holding.shares,avgCost:holding.avgCost,
      currency,nativeCost,cost:null,etf:quote?.instrument==="etf",taxCategory:holding.taxCategory||"auto",taxClass:null,taxBasis:hk?"not_applicable_hk":"not_applicable_us",market,...(quote?.savedAt?{savedAt:quote.savedAt,stockUrl:quote.stockUrl??null}:{})};
    const age=iso=>{const t=Date.parse(iso||"");return Number.isFinite(t)&&t<=now+300000?now-t:null};
    if(nativeCost>1e12)return {...base,nativeCost:null,hasQuote:false,missingReason:"valuation_precision_limit"};
    const qa=age(quote?.quotedAt);
    if(quote?.currency!==currency||hk&&(quote?.code!==holding.code||quote?.exchange!=="HKG")||!Number.isFinite(quote.price)||quote.price<=0||qa===null||qa>30*86400000)
      return {...base,hasQuote:false,missingReason:hk?"hk_quote_missing":"us_quote_missing"};
    const nativeMarketValue=precise(holding.shares*quote.price),nativeUnrealized=precise(nativeMarketValue-nativeCost);
    if(!Number.isSafeInteger(Math.round(nativeMarketValue*100)))return {...base,hasQuote:false,missingReason:"valuation_overflow"};
    const native={...base,price:quote.price,exchange:quote.exchange??null,priceSource:quote.priceSource||(hk?"hk_reference":"us_reference"),quotedAt:quote.quotedAt,nativeMarketValue,nativeUnrealized,stockUrl:quote.sourceUrl||quote.stockUrl||null};
    const fx=quote.fx,fa=age(fx?.at),sources=["twelve-data","bank-of-taiwan","yahoo-finance"];
    if(fx?.pair!==(hk?"HKD/TWD":"USD/TWD")||typeof fx.rate!=="number"||!Number.isFinite(fx.rate)||fx.rate<(hk?1:10)||fx.rate>(hk?30:100)||!sources.includes(fx.source)||fa===null||fa>30*86400000)
      return {...native,hasQuote:false,missingReason:hk?"hkd_twd_missing":"usd_twd_missing"};
    const marketValue=precise(nativeMarketValue*fx.rate),cost=precise(nativeCost*fx.rate);
    if(!Number.isFinite(marketValue)||!Number.isFinite(cost)||Math.abs(marketValue)>1e12||Math.abs(cost)>1e12)return {...native,hasQuote:false,missingReason:"valuation_overflow"};
    const fee=hk?null:holding.feeSchedule;
    const feesKnown=Boolean(fee&&["rate","perShare","minimum","flat","regulatoryRate"].every(k=>typeof fee[k]==="number"&&Number.isFinite(fee[k])&&fee[k]>=0));
    const nativeSellFee=feesKnown?round(Math.max(fee.minimum,nativeMarketValue*fee.rate+holding.shares*fee.perShare)+fee.flat+nativeMarketValue*fee.regulatoryRate,2):null;
    const nativeNetUnrealized=feesKnown?precise(nativeUnrealized-nativeSellFee):null;
    const sellFee=feesKnown?precise(nativeSellFee*fx.rate):null,unrealized=marketValue-cost-(sellFee??0);
    const stale=quote.stale===true||fx.stale===true||qa>5*86400000||fa>(quote.savedAt?3:5)*86400000;
    return {...native,fx,cost,marketValue,netValue:feesKnown?marketValue-sellFee:null,unrealized,unrealizedPct:round((nativeNetUnrealized??nativeUnrealized)/nativeCost*100,2),
      nativeSellFee,nativeNetUnrealized,feesKnown,feeSchedule:fee??null,netUnrealized:feesKnown?unrealized:null,unrealizedBasis:feesKnown?"after_configured_fees":"before_fees",
      sellFee,sellTax:feesKnown?0:null,prevClose:quote.prevClose??null,dayChange:null,dayChangePct:null,hasQuote:true,stale,
      currentMarketValue:stale?null:marketValue,valuationBasis:stale?"last_known_estimate":"latest_available"};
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
  const priced=rows.filter(r=>r.hasQuote&&!(r.currency==="HKD"&&r.stale));
  const sum=(list,key)=>{const v=list.reduce((t,r)=>t+(r[key]||0),0);return rows.some(r=>Boolean(r.currency))?Number(v.toPrecision(15)):round(v);};
  const marketValue=sum(priced,"marketValue"),pricedCost=sum(priced,"cost");
  const isPartial=rows.some(r=>!r.hasQuote||r.stale);
  const withWeight=rows.map(r=>({...r,weight:!isPartial&&r.hasQuote&&marketValue>0?round(r.marketValue/marketValue*100,2):null,knownWeightPct:priced.includes(r)&&marketValue>0?round(r.marketValue/marketValue*100,2):null,weightBasis:isPartial?"priced_subtotal":"complete_holdings"}));
  const unrealized=sum(priced,"unrealized");
  const dayKnown=priced.filter(r=>r.dayChange!=null),dayChange=sum(dayKnown,"dayChange");
  const prevValue=sum(dayKnown,"marketValue")-dayChange;
  const missing=rows.filter(r=>!r.hasQuote).map(r=>r.code);
  return {rows:withWeight,count:rows.length,pricedCount:priced.length,missing,partial:missing.length>0||rows.some(r=>r.stale),staleCount:rows.filter(r=>r.stale).length,completeMarketValue:missing.length||rows.some(r=>r.stale)?null:marketValue,
    dayChangeCount:dayKnown.length,dayChangePartial:dayKnown.length<priced.length,
    totalCost:sum(rows,"cost"),pricedCost,marketValue,netValue:missing.length||priced.some(r=>r.netValue===null)?null:sum(priced,"netValue"),feesUnknownCount:priced.filter(r=>Boolean(r.currency)&&!r.feesKnown).length,unrealizedBasis:!priced.length&&rows.length?"unknown":priced.some(r=>Boolean(r.currency)&&!r.feesKnown)?(priced.every(r=>Boolean(r.currency)&&!r.feesKnown)?"before_fees":"mixed_before_and_after_fees"):"after_configured_fees",
    unrealized,unrealizedPct:pricedCost>0?round(unrealized/pricedCost*100,2):0,
    dayChange,dayChangePct:prevValue>0?round(dayChange/prevValue*100,2):0};
}
