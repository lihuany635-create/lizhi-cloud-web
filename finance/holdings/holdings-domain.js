/* Holdings domain: pure validation and P/L math for Taiwan stocks. No I/O. */
(function(root,factory){
  "use strict";
  const api=factory();
  if(typeof module==="object"&&module.exports)module.exports=api;
  root.FinanceHoldingsDomain=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(){
  "use strict";
  const CODE_RE=/^(?:[0-9]{4,6}[A-Z]?|US:[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z0-9]{1,2})?)$/;
  const DEFAULT_FEES=Object.freeze({feeRate:0.001425,feeDiscount:1,minFee:20,stockTaxRate:0.003,etfTaxRate:0.001});
  const round=(value,digits=0)=>{const f=10**digits;return Math.round((value+Number.EPSILON)*f)/f;};
  const fail=(field,message)=>Object.assign(new RangeError(message),{code:"HOLDING_INVALID",field});

  function isEtf(code){return /^00/.test(String(code||""));}
  // Securities transaction tax class. "auto" is only a guess from the code (00xxx → ETF 0.1%);
  // the owner can pin the real class (e.g. a tax-exempt bond ETF) per holding.
  const TAX_CATEGORIES=Object.freeze(["auto","stock","etf","exempt"]);
  function taxRule(code,category="auto",fees=DEFAULT_FEES){
    const c=TAX_CATEGORIES.includes(category)?category:"auto";
    const resolved=c==="auto"?(isEtf(code)?"etf":"stock"):c;
    const rate=resolved==="exempt"?0:resolved==="etf"?fees.etfTaxRate:fees.stockTaxRate;
    return {category:c,resolved,rate,basis:c==="auto"?"estimated_from_code":"owner_set"};
  }

  function parseDecimal(input,field,label,{max=1e9,digits=4}={}){
    const text=String(input??"").trim().replace(/,/g,"");
    if(!/^\d+(\.\d+)?$/.test(text))throw fail(field,`${label}必須是正數。`);
    const decimals=(text.split(".")[1]||"").length;
    if(decimals>digits)throw fail(field,digits?`${label}最多 ${digits} 位小數。`:`${label}必須是整數。`);
    const value=Number(text);
    if(!(value>0)||value>max)throw fail(field,`${label}超出範圍。`);
    return value;
  }

  // avgCost = average cost per share INCLUDING buy fees (what the broker app shows as 成本均價).
  function validateHolding(input={}){
    const code=String(input.code??"").trim().toUpperCase();
    if(!CODE_RE.test(code))throw fail("code","股票代號格式不正確（例如 2330、0050、US:AAPL）。");
    const shares=parseDecimal(input.shares,"shares","股數",{max:1e9,digits:0});
    const avgCost=parseDecimal(input.avgCost,"avgCost","平均成本",{max:1e6,digits:4});
    const name=String(input.name??"").trim().slice(0,40);
    const note=String(input.note??"").trim().slice(0,200);
    const taxCategory=input.taxCategory==null||input.taxCategory===""?"auto":String(input.taxCategory);
    if(code.startsWith("US:")&&taxCategory!=="auto")throw fail("taxCategory","美股不套用台股證交稅，請選「自動」。");
    if(!TAX_CATEGORIES.includes(taxCategory))throw fail("taxCategory","證交稅類別不正確。");
    return Object.freeze({code,shares,avgCost,name,note,taxCategory});
  }

  function normalizeFees(input={}){
    const fees={...DEFAULT_FEES};
    for(const key of Object.keys(DEFAULT_FEES)){const value=Number(input[key]);if(input[key]!=null&&input[key]!==""&&Number.isFinite(value)&&value>=0)fees[key]=value;}
    if(fees.feeDiscount>1)fees.feeDiscount=1;
    return Object.freeze(fees);
  }

  // Estimated cost to sell everything now: broker fee (with discount, minimum) + securities transaction tax.
  function sellCosts(code,shares,price,fees=DEFAULT_FEES,taxCategory="auto"){
    const gross=shares*price;
    const fee=gross>0?Math.max(fees.minFee,Math.floor(gross*fees.feeRate*fees.feeDiscount)):0;
    const tax=Math.floor(gross*taxRule(code,taxCategory,fees).rate);
    return {fee,tax};
  }

  function computeHolding(holding,quote,fees=DEFAULT_FEES,now=Date.now()){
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
    const base={id:holding.id,code:holding.code,name:quote?.name||holding.name||holding.code,shares:holding.shares,avgCost:holding.avgCost,cost,note:holding.note||"",etf:rule.resolved==="etf",
      taxCategory:rule.category,taxClass:rule.resolved,taxBasis:rule.basis};
    if(!quote||!(quote.price>0))return Object.freeze({...base,hasQuote:false});
    const price=quote.price,marketValue=round(holding.shares*price);
    const {fee,tax}=sellCosts(holding.code,holding.shares,price,fees,holding.taxCategory);
    const netValue=marketValue-fee-tax,unrealized=round(netValue-cost);
    const prev=quote.prevClose>0?quote.prevClose:null;
    return Object.freeze({...base,hasQuote:true,price,priceSource:quote.priceSource||"last",prevClose:prev,quotedAt:quote.quotedAt||null,market:quote.market||null,
      marketValue,sellFee:fee,sellTax:tax,netValue,unrealized,unrealizedPct:cost>0?round(unrealized/cost*100,2):0,
      // Without a previous close the day change is unknown, not zero.
      dayChange:prev?round((price-prev)*holding.shares):null,dayChangePct:prev?round((price-prev)/prev*100,2):null});
  }

  function summarize(holdings,quotes={},fees=DEFAULT_FEES,now=Date.now()){
    const rows=holdings.map(h=>computeHolding(h,quotes["holding:"+h.id]||quotes[h.code],fees,now));
    const priced=rows.filter(r=>r.hasQuote);
    const sum=(list,key)=>round(list.reduce((t,r)=>t+(r[key]||0),0));
    const marketValue=sum(priced,"marketValue"),pricedCost=sum(priced,"cost");
    const withWeight=rows.map(r=>Object.freeze({...r,weight:r.hasQuote&&marketValue>0?round(r.marketValue/marketValue*100,2):null}));
    const unrealized=sum(priced,"unrealized");
    const dayKnown=priced.filter(r=>r.dayChange!=null),dayChange=sum(dayKnown,"dayChange");
    const prevValue=sum(dayKnown,"marketValue")-dayChange;
    const missing=rows.filter(r=>!r.hasQuote).map(r=>r.code);
    return Object.freeze({
      rows:withWeight,count:rows.length,pricedCount:priced.length,missing,partial:missing.length>0,
      dayChangeCount:dayKnown.length,dayChangePartial:dayKnown.length<priced.length,
      totalCost:sum(rows,"cost"),pricedCost,marketValue,netValue:sum(priced,"netValue"),
      unrealized,unrealizedPct:pricedCost>0?round(unrealized/pricedCost*100,2):0,
      dayChange,dayChangePct:prevValue>0?round(dayChange/prevValue*100,2):0
    });
  }

  // Deterministic, descriptive observations (not advice). Shown even without a local model.
  function insights(summary){
    const out=[],rows=summary.rows.filter(r=>r.hasQuote);
    if(!summary.count)return out;
    if(summary.missing.length)out.push({level:"warn",text:`部分估值：${summary.missing.join("、")} 目前缺股價或匯率，未計入市值與損益（不是以 0 元計算）。`});
    const guessed=summary.rows.filter(r=>r.taxBasis==="estimated_from_code"&&r.taxClass==="etf");
    if(guessed.length)out.push({level:"info",text:`${guessed.map(r=>r.code).join("、")} 的證交稅依代號推定為 ETF 0.1%；若為免稅債券 ETF 或其他類別，請在編輯中指定。`});
    if(!rows.length)return out;
    const top=rows.slice().sort((a,b)=>b.weight-a.weight)[0];
    if(rows.length>1&&top.weight>=40)out.push({level:"info",text:`${top.name}（${top.code}）占持股市值 ${top.weight}%，集中度偏高。`});
    const best=rows.slice().sort((a,b)=>b.unrealizedPct-a.unrealizedPct)[0],worst=rows.slice().sort((a,b)=>a.unrealizedPct-b.unrealizedPct)[0];
    if(best.unrealizedPct>0)out.push({level:"good",text:`報酬率最高：${best.name}（${best.code}）${best.unrealizedPct>0?"+":""}${best.unrealizedPct}%。`});
    if(worst.unrealizedPct<0)out.push({level:"bad",text:`報酬率最低：${worst.name}（${worst.code}）${worst.unrealizedPct}%。`});
    const fallback=rows.filter(r=>r.currency!=="USD"&&r.priceSource!=="last");
    if(fallback.length)out.push({level:"info",text:`${fallback.map(r=>r.code).join("、")} 尚無成交價，以委買賣中價或昨收估算。`});
    return out;
  }

  // Compact, numbers-only context for an AI summary. No notes, no account data.
  function aiContext(summary){
    return Object.freeze({
      currency:"TWD",totals:{cost:summary.pricedCost,marketValue:summary.marketValue,unrealized:summary.unrealized,unrealizedPct:summary.unrealizedPct,dayChange:summary.dayChange,dayChangePct:summary.dayChangePct},
      holdings:summary.rows.filter(r=>r.hasQuote).slice(0,30).map(r=>({code:r.code,name:r.name,etf:r.etf,taxClass:r.taxClass,shares:r.shares,avgCost:r.avgCost,price:r.price,weight:r.weight,unrealized:r.unrealized,unrealizedPct:r.unrealizedPct,dayChangePct:r.dayChangePct})),
      missing:summary.missing
    });
  }

  return Object.freeze({CODE_RE,DEFAULT_FEES,TAX_CATEGORIES,isEtf,taxRule,validateHolding,normalizeFees,sellCosts,computeHolding,summarize,insights,aiContext});
});
