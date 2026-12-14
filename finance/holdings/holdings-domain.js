/* Holdings domain: pure validation and P/L math for Taiwan stocks. No I/O. */
(function(root,factory){
  "use strict";
  const api=factory();
  if(typeof module==="object"&&module.exports)module.exports=api;
  root.FinanceHoldingsDomain=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(){
  "use strict";
  const CODE_RE=/^(?:HK:(?!0000)[0-9]{4}|[0-9]{4,6}[A-Z]?|US:[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z0-9]{1,2})?)$/;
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

// Count places in the canonical decimal representation; never divide by a binary fraction.
// No epsilon or rounding: e.g. 0.1 + 0.2 remains over-precision and is rejected.
  function hasDecimalPlaces(value,places){
 if(typeof value!=="number"||!Number.isFinite(value)||!Number.isInteger(places)||places<0)return false;
 const [coefficient,exponent="0"]=value.toString().toLowerCase().split("e");
 const fraction=(coefficient.split(".")[1]||"").replace(/0+$/,"");
 return Math.max(0,fraction.length-Number(exponent))<=places;
}

  function parseDecimal(input,field,label,{max=1e9,digits=4}={}){
    if(typeof input==="number"){
      if(!hasDecimalPlaces(input,digits))throw fail(field,`${label}小數位數超出限制。`);
      if(!(input>0)||input>max)throw fail(field,`${label}超出範圍。`);
      return input;
    }
    const text=String(input??"").trim().replace(/,/g,"");
    if(!/^\d+(\.\d+)?$/.test(text))throw fail(field,`${label}必須是正數。`);
    const decimals=(text.split(".")[1]||"").replace(/0+$/,"").length;
    if(decimals>digits)throw fail(field,digits?`${label}最多 ${digits} 位小數。`:`${label}必須是整數。`);
    const value=Number(text);
    if(!(value>0)||value>max)throw fail(field,`${label}超出範圍。`);
    return value;
  }

  // avgCost = average cost per share INCLUDING buy fees (what the broker app shows as 成本均價).
  function validateHolding(input={}){
    let code=String(input.code??"").trim().toUpperCase();
    const hk=/^(?:HK:(0?\d{1,4})|(0?\d{1,4})\.HK)$/.exec(code);
    if(hk){const n=Number(hk[1]??hk[2]);if(n>0&&n<10000)code="HK:"+String(n).padStart(4,"0");}

    if(/^[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z0-9]{1,2})?$/.test(code))code="US:"+code;
    if(!CODE_RE.test(code))throw fail("code","股票代號格式不正確（例如 2330、US:AAPL、0076.HK）。");
    const shares=parseDecimal(input.shares,"shares","股數",{max:1e9,digits:code.startsWith("US:")?6:0});
    const avgCost=parseDecimal(input.avgCost,"avgCost","平均成本",{max:1e6,digits:4});
    const name=String(input.name??"").trim().slice(0,40);
    const note=String(input.note??"").trim().slice(0,200);
    const taxCategory=input.taxCategory==null||input.taxCategory===""?"auto":String(input.taxCategory);
    if((code.startsWith("US:")||code.startsWith("HK:"))&&taxCategory!=="auto")throw fail("taxCategory","美股、港股不套用台股證交稅，請選「自動」。");
    if(!code.startsWith("US:")&&input.feeSchedule!=null)throw fail("feeSchedule","此券商費率欄只適用美股。");
    if(!TAX_CATEGORIES.includes(taxCategory))throw fail("taxCategory","證交稅類別不正確。");
    return Object.freeze({code,shares,avgCost,name,note,taxCategory,...(input.feeSchedule!==undefined?{feeSchedule:normalizeUsFees(input.feeSchedule)}:{})});
  }

  function normalizeUsFees(value){
    if(value===null)return null;
    const keys=["broker","rate","perShare","minimum","flat","regulatoryRate"];
    if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k))||!keys.every(k=>Object.hasOwn(value,k)))throw fail("feeSchedule","美股券商費率設定不完整。");
    if(typeof value.broker!=="string"||!value.broker.trim()||value.broker.length>60)throw fail("feeSchedule","券商名稱不正確。");
    for(const k of keys.slice(1))if(typeof value[k]!=="number"||!Number.isFinite(value[k])||value[k]<0||value[k]>(["rate","regulatoryRate"].includes(k)?0.1:1000)||!hasDecimalPlaces(value[k],8))throw fail("feeSchedule","美股費率超出範圍。");
    return {...value};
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
    const priced=rows.filter(r=>r.hasQuote&&!(r.currency==="HKD"&&r.stale));
    const sum=(list,key)=>{const v=list.reduce((t,r)=>t+(r[key]||0),0);return rows.some(r=>Boolean(r.currency))?Number(v.toPrecision(15)):round(v);};
    const marketValue=sum(priced,"marketValue"),pricedCost=sum(priced,"cost");
    const isPartial=rows.some(r=>!r.hasQuote||r.stale);
    const withWeight=rows.map(r=>Object.freeze({...r,weight:!isPartial&&r.hasQuote&&marketValue>0?round(r.marketValue/marketValue*100,2):null,knownWeightPct:priced.includes(r)&&marketValue>0?round(r.marketValue/marketValue*100,2):null,weightBasis:isPartial?"priced_subtotal":"complete_holdings"}));
    const unrealized=sum(priced,"unrealized");
    const dayKnown=priced.filter(r=>r.dayChange!=null),dayChange=sum(dayKnown,"dayChange");
    const prevValue=sum(dayKnown,"marketValue")-dayChange;
    const missing=rows.filter(r=>!r.hasQuote).map(r=>r.code);
    return Object.freeze({
      rows:withWeight,count:rows.length,pricedCount:priced.length,missing,partial:missing.length>0||rows.some(r=>r.stale),staleCount:rows.filter(r=>r.stale).length,completeMarketValue:missing.length||rows.some(r=>r.stale)?null:marketValue,
      dayChangeCount:dayKnown.length,dayChangePartial:dayKnown.length<priced.length,
      totalCost:sum(rows,"cost"),pricedCost,marketValue,netValue:missing.length||priced.some(r=>r.netValue===null)?null:sum(priced,"netValue"),feesUnknownCount:priced.filter(r=>Boolean(r.currency)&&!r.feesKnown).length,unrealizedBasis:!priced.length&&rows.length?"unknown":priced.some(r=>Boolean(r.currency)&&!r.feesKnown)?(priced.every(r=>Boolean(r.currency)&&!r.feesKnown)?"before_fees":"mixed_before_and_after_fees"):"after_configured_fees",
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
    const fallback=rows.filter(r=>!r.currency&&r.priceSource!=="last");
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

  return Object.freeze({CODE_RE,DEFAULT_FEES,TAX_CATEGORIES,hasDecimalPlaces,isEtf,taxRule,validateHolding,normalizeUsFees,normalizeFees,sellCosts,computeHolding,summarize,insights,aiContext});
});
