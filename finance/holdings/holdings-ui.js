/* Holdings page controller + renderer. Owns its state; FinanceHome only mounts it and forwards events. */
(function(root,factory){
  "use strict";
  const isNode=typeof module==="object"&&module.exports;
  const api=factory(isNode?require("./holdings-domain.js"):root.FinanceHoldingsDomain);
  if(isNode)module.exports=api;
  root.FinanceHoldingsUi=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(Domain){
  "use strict";
  const esc=value=>String(value??"").replace(/[&<>'"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"})[c]);
  const twd=value=>new Intl.NumberFormat("zh-TW",{style:"currency",currency:"TWD",maximumFractionDigits:Math.abs(value)>0&&Math.abs(value)<1?6:0}).format(value||0);
  const num=(value,digits=2)=>new Intl.NumberFormat("zh-TW",{maximumFractionDigits:digits}).format(value||0);
  const signed=(value,fmt=twd)=>`${value>0?"+":""}${fmt(value)}`;
  const pct=value=>`${value>0?"+":""}${num(value,Math.abs(value)>0&&Math.abs(value)<0.01?8:2)}%`;
  const tone=value=>value>0?"up":value<0?"down":"flat";
  const sourceLabel={last:"成交價",mid:"委買賣中價",bid:"委買價",ask:"委賣價",prev_close:"昨收"};
  const REFRESH_MS=30000,US_REFRESH_MS=5*60_000;
  const currency=(value,ccy,digits=2)=>value==null?"—":`${ccy==="HKD"?"HK$":"US$"}${num(value,digits)}`;
  const marketOf=code=>code.startsWith("HK:")?"HK":code.startsWith("US:")?"US":"TW";
  const isForeign=code=>marketOf(code)!=="TW";
  const messages=(typeof globalThis!=="undefined"&&globalThis.FinanceHoldingsCloudSync?.messages)||{HOLDINGS_AUTH_REQUIRED:"未登入，持股只存在本機。",HOLDINGS_CLOUD_NOT_ENABLED:"雲端持股表尚未建立，持股只存在本機。"};

  // Taipei regular session Mon–Fri 09:00–13:35 (quotes settle shortly after close).
  function marketOpen(date=new Date()){
    const parts=Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Taipei",weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(date).map(p=>[p.type,p.value]));
    if(["Sat","Sun"].includes(parts.weekday))return false;
    const minutes=Number(parts.hour)*60+Number(parts.minute);
    return minutes>=540&&minutes<=815;
  }
  function timeLabel(iso){if(!iso)return "—";const d=new Date(iso);return Number.isNaN(d.getTime())?"—":new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).format(d);}

  const TAX_LABEL={auto:"自動判斷（00 開頭視為 ETF 0.1%）",stock:"股票 0.3%",etf:"ETF 0.1%",exempt:"免徵（例：適用停徵的債券 ETF）"};
  const FEES_KEY="feeSettings";

  function create({store,quotes,cloud=null,onChange=()=>{},now=()=>new Date()}){
    const s={loaded:false,loading:false,scope:undefined,holdings:[],unclaimed:[],conflicts:[],quotes:{},savedUS:{},fetchedAt:null,quoteState:"idle",quoteError:"",
      edit:null,draft:null,formError:"",formField:"",deleteId:null,fees:Domain.DEFAULT_FEES,feeMeta:null,
      ai:{state:"idle",summary:"",points:[],error:""},active:false,marketFilter:"all",autoRefresh:true,cloud:{state:cloud?"idle":"off",message:"",at:null}};
    let timer=null,syncTimer=null,syncBusy=false,scopeRead=0,lastUSFetch=0;
    const changed=()=>onChange();
    async function loadFees(){
      const meta=await store.getMeta(FEES_KEY,null);
      s.feeMeta=meta;
      s.fees=Domain.normalizeFees(meta?{feeDiscount:meta.feeDiscount,minFee:meta.minFee}:{});
    }
    // Re-read everything that depends on who is signed in. Called on load, after sync and on auth changes.
    async function reloadScope(){
      const read=++scopeRead,scope=await store.scope();
      const rows=await store.list(),unclaimed=scope?await store.unclaimed():[],conflicts=await store.conflicts();
      const meta=await store.getMeta(FEES_KEY,null),auto=(await store.getMeta("autoRefresh",true))!==false;
      const verifiedScope=await store.scope();
      if(read!==scopeRead||verifiedScope!==scope)return false;
      if(scope!==s.scope){s.savedUS={};s.edit=null;s.draft=null;s.deleteId=null;s.ai={state:"idle",summary:"",points:[],error:""};}
      s.scope=scope;s.holdings=rows;s.unclaimed=unclaimed;s.conflicts=conflicts;
      s.feeMeta=meta;s.fees=Domain.normalizeFees(meta?{feeDiscount:meta.feeDiscount,minFee:meta.minFee}:{});
      s.autoRefresh=auto;
      return true;
    }
    async function cloudSync(quiet=false){
      if(!cloud||syncBusy)return;syncBusy=true;
      const before=JSON.stringify([s.scope,s.holdings,s.unclaimed,s.conflicts,s.fees,s.savedUS]),oldState=s.cloud.state;
      try{
      if(!quiet){s.cloud={...s.cloud,state:"syncing"};changed();}
      const result=await cloud.sync();
      if(!await reloadScope())return;
      if(s.scope&&s.holdings.some(h=>h.code.startsWith("US:"))&&cloud.readUsValuations){
        const scope=s.scope,read=scopeRead;
        try{
          const snapshots=await cloud.readUsValuations();
          if(scope===s.scope&&read===scopeRead)s.savedUS=snapshots;
        }catch{/* Saving was never assumed. Keep this owner's last read verified snapshot, if any. */}
      }
      if(result?.state==="ok")s.cloud={state:"ok",message:"",at:result.at};
      else if(result?.state==="conflict")s.cloud={state:"conflict",message:"",at:result.at||s.cloud.at};
      else s.cloud={state:result?.state==="local"?"local":"error",message:result?.code||result?.errors?.[0]?.code||"",at:s.cloud.at};
      if(result?.pulled&&s.holdings.some(h=>!s.quotes[h.code]))void refresh({silent:true});
      if(!quiet||oldState!==s.cloud.state||before!==JSON.stringify([s.scope,s.holdings,s.unclaimed,s.conflicts,s.fees,s.savedUS]))changed();
      }finally{syncBusy=false;}
    }

    async function load(){
      if(s.loading)return;s.loading=true;
      try{
        const cached=await store.getMeta("lastQuotes",null);
        if(cached?.quotes){s.quotes=cached.quotes;s.fetchedAt=cached.fetchedAt;}
        if(await reloadScope())s.loaded=true;
      }catch(error){s.quoteError=error.message||"無法讀取持股資料。";}
      finally{s.loading=false;changed();}
      if(s.holdings.length)void refresh({silent:true});
      void cloudSync();
    }
    // Sign-in, sign-out or account switch: never keep showing the previous owner's holdings.
    async function authChanged(){
      ++scopeRead;
      s.loaded=false;s.scope=undefined;s.savedUS={};s.holdings=[];s.unclaimed=[];s.conflicts=[];
      s.edit=null;s.draft=null;s.deleteId=null;s.ai={state:"idle",summary:"",points:[],error:""};
      s.cloud={state:cloud?"idle":"off",message:"",at:null};changed();
      if(!s.active)return;
      try{if(await reloadScope()){s.loaded=true;changed();void refresh({silent:true});void cloudSync();}}
      catch(error){s.quoteError=error.message||"無法讀取持股資料。";changed();}
    }
    const codesOrAll=()=>s.holdings.map(h=>h.code);
    async function refresh({silent=false}={}){
      if(!s.holdings.length||s.quoteState==="loading")return;
      s.quoteState="loading";if(!silent)s.quoteError="";changed();
      try{
        const codes=s.holdings.map(h=>h.code);
        if(codes.some(isForeign))lastUSFetch=now().getTime();
        const result=await quotes.fetchQuotes(codes);
        // Keep the last known quote only for failed lookups, not for a confirmed missing quote.
        const previous=s.quotes,failed=new Set(result.failed||[]),next={...previous};
        for(const code of failed)if(next[code])next[code]={...next[code],stale:true};
        for(const code of codes){if(!failed.has(code))delete next[code];}
        for(const [code,q] of Object.entries(result.quotes||{})){if(isForeign(code)&&s.holdings.some(h=>h.code===code)&&previous[code]?.fx&&!Domain.computeHolding(s.holdings.find(h=>h.code===code),q,s.fees,now().getTime()).hasQuote)result.quotes[code]={...q,fx:{...previous[code].fx,stale:true},stale:true};}
        s.quotes={...next,...result.quotes};s.fetchedAt=result.fetchedAt;s.quoteState="ok";
        s.quoteError=result.failed?.length?`部分報價暫時取不到：${result.failed.join("、")}`:"";
        await store.setMeta("lastQuotes",{quotes:s.quotes,fetchedAt:s.fetchedAt});
      }catch(error){for(const code of codesOrAll())if(s.quotes[code])s.quotes[code]={...s.quotes[code],stale:true};s.quoteState="error";s.quoteError=error.message||"取得報價失敗。";try{await store.setMeta("lastQuotes",{quotes:s.quotes,fetchedAt:s.fetchedAt})}catch{}}
      changed();
    }
    function schedule(){
      clearInterval(timer);clearInterval(syncTimer);timer=null;syncTimer=null;
      if(s.active&&cloud)syncTimer=setInterval(async()=>{if(!globalThis.document?.hidden&&!s.edit&&!s.draft&&!s.deleteId)await cloudSync(true);},60000);
      if(s.active&&s.autoRefresh)timer=setInterval(()=>{if(!globalThis.document?.hidden&&(marketOpen(now())||s.holdings.some(h=>isForeign(h.code))&&now().getTime()-lastUSFetch>=US_REFRESH_MS))void refresh({silent:true});},REFRESH_MS);
    }
    function setActive(active){
      if(active===s.active)return;s.active=active;
      if(active&&!s.loaded)void load();
      else if(active){void cloudSync();}
      if(active&&s.holdings.length&&(!s.fetchedAt||Date.now()-new Date(s.fetchedAt).getTime()>REFRESH_MS))void refresh({silent:true});
      schedule();
    }
    function marketQuotes(){
      const market={...s.quotes};
      for(const h of s.holdings){
        const saved=Object.hasOwn(s.savedUS,h.id)?s.savedUS[h.id]:null;
        if(saved&&!Domain.computeHolding(h,s.quotes[h.code],s.fees,now().getTime()).hasQuote&&!h.dirty&&saved.code===h.code&&saved.version===h.version)
          market["holding:"+h.id]={...saved,stale:true};
      }
      return market;
    }
    function summary(){
      return Domain.summarize(s.holdings,marketQuotes(),s.fees,now().getTime());
    }
    const taiwanSummary=()=>Domain.summarize(s.holdings.filter(h=>marketOf(h.code)==="TW"),s.quotes,s.fees);

    async function submit(form){
      const kind=form.dataset.holdingsForm,data=Object.fromEntries(new FormData(form).entries());
      if(kind==="holding"){
        try{
          if(data.feeBroker!==undefined){
            const feeKeys=["feeRate","feePerShare","feeMinimum","feeFlat","feeRegulatoryRate"],all=[data.feeBroker,...feeKeys.map(k=>data[k])];
            if(all.some(v=>String(v||"").trim())){
              if(all.some(v=>String(v??"").trim()===""))throw Object.assign(new Error("請完整填寫券商及五項費率，未知時保留全部空白。"),{field:"feeSchedule"});
              data.feeSchedule={broker:data.feeBroker,rate:Number(data.feeRate),perShare:Number(data.feePerShare),minimum:Number(data.feeMinimum),flat:Number(data.feeFlat),regulatoryRate:Number(data.feeRegulatoryRate)};
            }else data.feeSchedule=null;
          }
          const saved=await store.save(data,{id:s.edit?.id||undefined});
          s.holdings=await store.list();s.edit=null;s.draft=null;s.formError="";s.formField="";changed();
          if(!s.quotes[saved.code])void refresh({silent:true});
          void cloudSync();
        }catch(error){s.draft=data;s.formError=error.message;s.formField=error.field||"";changed();}
        return;
      }
      if(kind==="fees"){
        const fees=Domain.normalizeFees({feeDiscount:Number(data.feeDiscount)/10||1,minFee:data.minFee});
        const prev=s.feeMeta||{};
        await store.setMeta(FEES_KEY,{feeDiscount:fees.feeDiscount,minFee:fees.minFee,version:prev.version||0,dirty:true,conflict:null});
        await loadFees();changed();
        void cloudSync();
      }
    }
    async function action(name,id){
      if(name==="new"){s.edit={id:null};s.draft=null;s.formError="";s.deleteId=null;}
      else if(["market-all","market-TW","market-US","market-HK"].includes(name)){s.marketFilter=name.slice(7);}
      else if(name==="edit"){s.edit={id};s.draft=null;s.formError="";s.deleteId=null;}
      else if(name==="cancel"){s.edit=null;s.draft=null;s.formError="";}
      else if(name==="delete"){s.deleteId=id;}
      else if(name==="delete-cancel"){s.deleteId=null;}
      else if(name==="delete-confirm"){await store.remove(id);s.holdings=await store.list();s.deleteId=null;void cloudSync();}
      else if(name==="claim-legacy"){await store.claim(s.unclaimed.map(h=>h.id));await reloadScope();changed();return cloudSync();}
      else if(name==="dismiss-legacy"){s.unclaimed=[];}
      else if(name==="keep-local"||name==="keep-cloud"){await store.resolveConflict(id,name==="keep-local"?"local":"cloud");await reloadScope();changed();return cloudSync();}
      else if(name==="fees-keep-local"||name==="fees-keep-cloud"){
        const m=s.feeMeta,remote=m?.conflict;
        if(remote)await store.setMeta(FEES_KEY,name==="fees-keep-local"?{...m,version:remote.version,dirty:true,conflict:null}:{...remote,dirty:false,conflict:null});
        await loadFees();changed();return cloudSync();
      }
      else if(name==="cloud-sync")return cloudSync();
      else if(name==="refresh")return refresh();
      else if(name==="toggle-auto"){s.autoRefresh=!s.autoRefresh;await store.setMeta("autoRefresh",s.autoRefresh);schedule();}
      else if(name==="analyze")return analyze();
      changed();
    }
    async function analyze(){
      const sum=taiwanSummary();
      if(!sum.pricedCount){s.ai={state:"error",summary:"",points:[],error:"本機摘要目前僅支援台股，需至少一檔台股取得報價。"};return changed();}
      s.ai={state:"loading",summary:"",points:[],error:""};changed();
      try{const result=await quotes.analyze(Domain.aiContext(sum));s.ai={state:"ok",summary:result.summary,points:result.points,error:""};}
      catch(error){s.ai={state:"error",summary:"",points:[],error:error.message||"AI 分析失敗。"};}
      changed();
    }

    function kpis(sum){
      const noValue=sum.count>0&&!sum.pricedCount;
      const items=[["持股市值",noValue?"—":twd(sum.marketValue),"",sum.partial?`部分估值：${sum.pricedCount}／${sum.count} 檔可估值`:`${sum.count} 檔皆可估值`],
        ["投入成本",noValue?"—":twd(sum.pricedCost),"","美股、港股以目前匯率換算成本"],
        ["未實現損益",noValue?"—":signed(sum.unrealized),tone(sum.unrealized),`${pct(sum.unrealizedPct)}・台股扣估算費稅；美股依各檔券商設定，未設定者稅費前；港股稅費前`],
        ["今日損益",sum.dayChangeCount?signed(sum.dayChange):"—",sum.dayChangeCount?tone(sum.dayChange):"",
          !sum.dayChangeCount?"缺昨收，無法計算":sum.dayChangePartial?`${pct(sum.dayChangePct)}・僅 ${sum.dayChangeCount} 檔有昨收`:pct(sum.dayChangePct)]];
      return `<div class="fh-kpis">${items.map(([label,value,cls,hint])=>`<article class="fh-kpi ${cls}"><small>${label}</small><strong>${value}</strong><span>${esc(hint)}</span></article>`).join("")}</div>`;
    }
    function form(){
      const row=s.edit?.id?s.holdings.find(h=>h.id===s.edit.id):null;
      const v=s.draft||{code:row?.code||"",shares:row?.shares??"",avgCost:row?.avgCost??"",name:row?.name||"",note:row?.note||"",taxCategory:row?.taxCategory||"auto"};
      const fee=row?.feeSchedule||{};
      const err=name=>s.formField===name?`<span class="fh-error">${esc(s.formError)}</span>`:"";
      return `<form class="finance-form-card fh-form" data-holdings-form="holding" novalidate><div class="finance-form-head"><div><span>${row?"編輯持股":"登錄持股"}</span><h2>${esc(row?`${row.name||row.code}`:"新增一檔股票")}</h2></div><button type="button" class="finance-link" data-holdings-action="cancel">取消</button></div>
        <div class="finance-form-grid">
          <label>股票代號<input name="code" required maxlength="12" inputmode="text" autocapitalize="characters" placeholder="2330、US:AAPL 或 0076.HK" value="${esc(v.code??"")}">${err("code")}<small>台股填代號；美股成本用美元。港股填 0076.HK 或 HK:0076，港幣櫃台成本用港幣。</small></label>
          <label>持有股數<input name="shares" required inputmode="decimal" placeholder="台股、港股填股數整數；美股可填 0.125" value="${esc(v.shares??"")}">${err("shares")}</label>
          <label>平均成本（每股原幣，含手續費）<input name="avgCost" required inputmode="decimal" placeholder="598.5" value="${esc(v.avgCost??"")}">${err("avgCost")}</label>
          <label>名稱（選填，抓到報價會自動帶入）<input name="name" maxlength="40" value="${esc(v.name??"")}"></label>
          <label>台股證交稅類別（美股、港股請選自動）<select name="taxCategory">${Domain.TAX_CATEGORIES.map(c=>`<option value="${c}" ${(v.taxCategory||"auto")===c?"selected":""}>${esc(TAX_LABEL[c])}</option>`).join("")}</select>${err("taxCategory")}</label>
          <fieldset class="fh-wide"><legend>美股券商賣出費用（USD；未知請全部留空）</legend>
          <label>券商／方案<input name="feeBroker" maxlength="60" value="${esc(v.feeBroker??fee.broker??"")}"></label>
          ${[["feeRate","rate","比例費率（例 0.001）"],["feePerShare","perShare","每股費用"],["feeMinimum","minimum","最低費用"],["feeFlat","flat","固定費用"],["feeRegulatoryRate","regulatoryRate","監管費率"]].map(([key,f,label])=>`<label>${label}<input name="${key}" inputmode="decimal" value="${esc(v[key]??fee[f]??"")}"></label>`).join("")}${err("feeSchedule")}</fieldset>
          <label class="fh-wide">備註（選填，只存本機）<input name="note" maxlength="200" value="${esc(v.note??"")}"></label>
        </div>${s.formError&&!s.formField?`<p class="finance-form-error">${esc(s.formError)}</p>`:""}
        <footer><button type="button" class="finance-button" data-holdings-action="cancel">取消</button><button class="finance-button primary">儲存持股</button></footer></form>`;
    }
    function rows(sum){
      if(!sum.count)return `<div class="finance-empty"><h2>還沒有持股</h2><p>按「＋ 登錄持股」輸入股票代號、股數與平均成本，系統會抓即時股價幫你算損益。</p></div>`;
      return `<div class="fh-table" role="table" aria-label="持股明細"><div class="fh-tr fh-th" role="row"><span role="columnheader">股票</span><span role="columnheader">股數／均價</span><span role="columnheader">現價</span><span role="columnheader">市值</span><span role="columnheader">損益</span><span role="columnheader">權重</span><span role="columnheader"></span></div>
        ${sum.rows.slice().sort((a,b)=>(b.marketValue||0)-(a.marketValue||0)||a.code.localeCompare(b.code)).map(r=>{
          const confirm=s.deleteId===r.id,us=r.currency==="USD",hk=r.currency==="HKD",foreign=us||hk;
          return `<div class="fh-tr" role="row">
          <span role="cell" class="fh-name"><b>${esc(r.name)}</b><small>${esc(r.code)}${r.taxClass==="etf"?" · ETF":r.taxClass==="exempt"?" · 免證交稅":""}${r.market==="otc"?" · 上櫃":us?" · 美股":hk?" · 港股":""}</small></span>
          <span role="cell" data-label="股數／均價">${num(r.shares,us?6:0)} 股<small>均 ${foreign?currency(r.avgCost,r.currency,4):num(r.avgCost,4)}</small></span>
          <span role="cell" data-label="現價" class="${r.hasQuote&&r.dayChange!=null?tone(r.dayChange):""}">${foreign?(r.price?`${currency(r.price,r.currency,4)}<small>${esc(timeLabel(r.quotedAt))} · 參考價</small>`:`<em>缺${hk?"港股":"美股"}報價</em>`):r.hasQuote?`${num(r.price,2)}<small>${r.dayChangePct==null?"今日 —":pct(r.dayChangePct)}${r.priceSource!=="last"?` · ${sourceLabel[r.priceSource]||""}`:""}</small>`:`<em>無報價</em>`}</span>
          <span role="cell" data-label="市值">${r.hasQuote?twd(r.marketValue):"—"}<small>成本 ${foreign?currency(r.nativeCost,r.currency):twd(r.cost)}</small>${foreign&&r.price?`<small>原幣市值 ${currency(r.nativeMarketValue,r.currency)}</small>`:""}${r.savedAt?`<small>指令已存估值 · ${esc(timeLabel(r.savedAt))}</small>`:""}${r.fx?`<small>${esc(r.fx.pair)} ${num(r.fx.rate,4)} · ${esc(timeLabel(r.fx.at))} · ${esc(r.fx.source||"來源未知")}</small>`:foreign&&r.price?"<small>缺匯率，未計入總資產</small>":""}</span>
          <span role="cell" data-label="損益" class="${r.hasQuote?tone(r.unrealized):""}">${r.hasQuote?`${signed(r.unrealized)}<small>${pct(r.unrealizedPct)}${hk?" · 稅費前":us&&!r.feesKnown?" · 稅費前（券商未設定）":""}${r.stale?" · 過期估值":""}</small>`:"—"}</span>
          <span role="cell" data-label="權重">${r.weight==null?"—":`${num(r.weight,1)}%<i class="fh-bar" style="--w:${Math.min(100,r.weight)}%"></i>`}</span>
          <span role="cell" class="fh-actions">${confirm?`<button class="finance-button danger" data-holdings-action="delete-confirm" data-id="${esc(r.id)}">確認刪除</button><button class="finance-button" data-holdings-action="delete-cancel">取消</button>`:`<button class="finance-link" data-holdings-action="edit" data-id="${esc(r.id)}">編輯</button><button class="finance-link fh-del" data-holdings-action="delete" data-id="${esc(r.id)}">刪除</button>`}</span>
        </div>`;}).join("")}</div>`;
    }
    function insightCard(sum){
      const list=Domain.insights(sum);
      const ai=s.ai;
      return `<section class="finance-section fh-insights"><div class="finance-section-head"><div><small>PORTFOLIO NOTES</small><h2>持股觀察</h2></div><button class="finance-button" data-holdings-action="analyze" ${ai.state==="loading"||!taiwanSummary().pricedCount?"disabled":""}>${ai.state==="loading"?"AI 分析中…（本機模型約 30–90 秒）":"✦ AI 分析摘要"}</button></div>
        ${list.length?`<ul class="fh-notes">${list.map(i=>`<li class="${i.level}">${esc(i.text)}</li>`).join("")}</ul>`:`<p class="fh-muted">登錄持股並取得報價後，這裡會整理集中度與損益重點。</p>`}
        ${ai.state==="ok"?`<div class="fh-ai"><b>本機 AI 摘要</b><p>${esc(ai.summary)}</p>${ai.points.length?`<ul>${ai.points.map(p=>`<li>${esc(p)}</li>`).join("")}</ul>`:""}</div>`:""}
        ${ai.state==="error"?`<p class="fh-ai-error" role="alert">${esc(ai.error)}</p>`:""}
        <p class="fh-muted">本機 AI 只整理台股數據，不提供買賣建議；送出的資料僅限代號、股數、成本與損益，不含備註，且只送到這台電腦的 Finance AI Gateway。</p></section>`;
    }
    function feeCard(){
      const f=s.fees;
      return `<details class="finance-section fh-fees"><summary>手續費與稅率設定（損益估算用）</summary><form data-holdings-form="fees" class="fh-fee-form">
        <label>手續費折數<input name="feeDiscount" inputmode="decimal" value="${esc(num(f.feeDiscount*10,2))}"><small>例如 6 折填 6，無折扣填 10</small></label>
        <label>最低手續費（元）<input name="minFee" inputmode="numeric" value="${esc(f.minFee)}"></label>
        <button class="finance-button">儲存</button></form>
        ${s.feeMeta?.conflict?`<div class="fh-conflict" role="alert"><b>手續費設定有衝突</b><p>本機：${num(s.feeMeta.feeDiscount*10,2)} 折、最低 ${s.feeMeta.minFee} 元；雲端：${num(s.feeMeta.conflict.feeDiscount*10,2)} 折、最低 ${s.feeMeta.conflict.minFee} 元。</p><button class="finance-button" data-holdings-action="fees-keep-local">用本機設定</button><button class="finance-button" data-holdings-action="fees-keep-cloud">用雲端設定</button></div>`:""}
        <p class="fh-muted">台股手續費率 0.1425%；證交稅依每檔的「證交稅類別」：股票 0.3%、ETF 0.1%、免徵 0%（「自動」只是依代號推定）。未實現損益＝市值 − 賣出手續費 − 證交稅 − 成本，為估算值，實際以券商成交單為準。登入後這組設定會同步到雲端，ChatGPT 持股工具也用同一組設定計算。</p></details>`;
    }
    function cloudBadge(){
      const c=s.cloud,labels={off:"",idle:"雲端：準備中",syncing:"雲端：同步中…",ok:`雲端：已同步 ${timeLabel(c.at)}`,conflict:"雲端：有衝突待你選擇",local:"",error:""};
      const text=c.state==="local"||c.state==="error"?(messages[c.message]||"雲端同步失敗"):labels[c.state];
      if(!text)return "";
      return `<span class="fh-cloud ${c.state}">${esc(text)}${c.state==="error"?` <button class="finance-link" data-holdings-action="cloud-sync">重試</button>`:""}</span>`;
    }
    function legacyPanel(){
      if(!s.scope||!s.unclaimed.length)return "";
      return `<section class="finance-section fh-legacy" role="region" aria-label="未歸屬持股"><b>這台裝置有 ${s.unclaimed.length} 筆尚未歸屬帳號的持股</b>
        <p>（${s.unclaimed.map(h=>esc(h.code)).join("、")}）這是登入前或舊版本存在本機的資料。要歸入目前登入的帳號並同步到雲端嗎？不歸入也不會刪除，登出後仍看得到。</p>
        <button class="finance-button primary" data-holdings-action="claim-legacy">歸入我的帳號</button><button class="finance-button" data-holdings-action="dismiss-legacy">暫不處理</button></section>`;
    }
    function conflictPanel(){
      if(!s.conflicts.length)return "";
      const show=h=>h?`${esc(h.code)}・${num(h.shares,h.code.startsWith("US:")?6:0)} 股・均 ${num(h.avgCost,4)}${h.deletedAt?"（已刪除）":""}`:"雲端沒有這筆";
      return `<section class="finance-section fh-conflicts" role="alert"><b>有 ${s.conflicts.length} 筆持股在別的裝置也被修改過</b><p>兩邊的內容都保留著，請選擇要留下哪一個版本：</p>
        ${s.conflicts.map(h=>`<div class="fh-conflict"><p>本機：${show(h)}<br>雲端：${show(h.conflict.remote)}</p><button class="finance-button" data-holdings-action="keep-local" data-id="${esc(h.id)}">用本機版本</button><button class="finance-button" data-holdings-action="keep-cloud" data-id="${esc(h.id)}">用雲端版本</button></div>`).join("")}</section>`;
    }
    function render(){
      if(!s.loaded)return `<div class="finance-page-head"><div><span>HOLDINGS</span><h2>即時持股</h2></div></div><div class="finance-section"><p>讀取持股中…</p></div>`;
      const all=summary(),selected=s.marketFilter=== "all"?s.holdings:s.holdings.filter(h=>marketOf(h.code)===s.marketFilter);
      const sum=s.marketFilter==="all"?all:Domain.summarize(selected,marketQuotes(),s.fees,now().getTime());
      const quotedAt=sum.rows.map(r=>r.quotedAt).filter(Boolean).sort().pop();
      const status=s.quoteState==="loading"?"更新報價中…":s.quoteState==="error"?s.quoteError:s.fetchedAt?`成交時間 ${timeLabel(quotedAt)}・更新於 ${timeLabel(s.fetchedAt)}${s.holdings.some(h=>isForeign(h.code))?" · 跨市場參考價":marketOpen(now())?" · 盤中":" · 非交易時段"}`:"尚未取得報價";
      return `<div class="finance-page-head"><div><span>HOLDINGS · TWSE / TPEx</span><h2>即時持股</h2></div><div class="fh-head-actions"><button class="finance-button" data-holdings-action="refresh" ${s.quoteState==="loading"||!sum.count?"disabled":""}>↻ 更新報價</button><button class="finance-button primary" data-holdings-action="new">＋ 登錄持股</button></div></div>
        <div class="fh-status ${s.quoteState}" role="status"><span>${esc(status)}</span>${cloudBadge()}<button class="finance-link" data-holdings-action="toggle-auto">${s.autoRefresh?"盤中自動更新：開":"盤中自動更新：關"}</button></div>
        <div class="finance-actions" role="group" aria-label="持股市場">${[["all","全部市場"],["TW","台股"],["US","美股"],["HK","港股"]].map(([value,label])=>`<button class="finance-button" data-holdings-action="market-${value}" aria-pressed="${s.marketFilter===value}">${label}</button>`).join("")}</div>
        ${legacyPanel()}${conflictPanel()}
        ${s.edit?form():""}
        ${sum.count?kpis(sum):""}
        <section class="finance-section fh-list"><div class="finance-section-head"><div><small>POSITIONS</small><h2>持股明細</h2></div></div>${rows(sum)}</section>
        ${insightCard(sum)}${feeCard()}
        <p class="fh-muted fh-foot">報價來源：台股為臺灣證券交易所；美股、港股與 USD/TWD、HKD/TWD 為 Yahoo Finance 公開參考行情。港股目前限港幣櫃台，損益顯示稅費前。來源及時間逐檔顯示，過期值僅供估計。登入後持股（代號、名稱、股數、成本）會同步到你的私人 Supabase，供本人授權的 ChatGPT 理財工具查詢與更新（持股寫入功能啟用後）；備註只留在本機。不同帳號的持股在這台裝置上彼此分開。</p>`;
    }
    return Object.freeze({render,submit,action,setActive,load,refresh,authChanged,assetValuation:()=>s.loaded?summary():null,state:()=>s});
  }
  return Object.freeze({create,marketOpen});
});
