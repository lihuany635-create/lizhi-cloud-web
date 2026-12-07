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
  const twd=value=>new Intl.NumberFormat("zh-TW",{style:"currency",currency:"TWD",maximumFractionDigits:0}).format(value||0);
  const num=(value,digits=2)=>new Intl.NumberFormat("zh-TW",{maximumFractionDigits:digits}).format(value||0);
  const signed=(value,fmt=twd)=>`${value>0?"+":""}${fmt(value)}`;
  const pct=value=>`${value>0?"+":""}${num(value,2)}%`;
  const tone=value=>value>0?"up":value<0?"down":"flat";
  const sourceLabel={last:"成交價",mid:"委買賣中價",bid:"委買價",ask:"委賣價",prev_close:"昨收"};
  const REFRESH_MS=30000;
  const messages=(typeof globalThis!=="undefined"&&globalThis.FinanceHoldingsCloudSync?.messages)||{HOLDINGS_AUTH_REQUIRED:"未登入，持股只存在本機。",HOLDINGS_CLOUD_NOT_ENABLED:"雲端持股表尚未建立，持股只存在本機。"};

  // Taipei regular session Mon–Fri 09:00–13:35 (quotes settle shortly after close).
  function marketOpen(date=new Date()){
    const parts=Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Taipei",weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(date).map(p=>[p.type,p.value]));
    if(["Sat","Sun"].includes(parts.weekday))return false;
    const minutes=Number(parts.hour)*60+Number(parts.minute);
    return minutes>=540&&minutes<=815;
  }
  function timeLabel(iso){if(!iso)return "—";const d=new Date(iso);return Number.isNaN(d.getTime())?"—":new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).format(d);}

  function create({store,quotes,cloud=null,onChange=()=>{},now=()=>new Date()}){
    const s={loaded:false,loading:false,holdings:[],quotes:{},fetchedAt:null,quoteState:"idle",quoteError:"",edit:null,draft:null,formError:"",formField:"",deleteId:null,fees:Domain.DEFAULT_FEES,
      ai:{state:"idle",summary:"",points:[],error:""},active:false,autoRefresh:true,cloud:{state:cloud?"idle":"off",message:"",at:null}};
    let timer=null;
    const changed=()=>onChange();
    async function cloudSync(){
      if(!cloud)return;
      s.cloud={...s.cloud,state:"syncing"};changed();
      const result=await cloud.sync();
      if(result?.ok){s.cloud={state:"ok",message:"",at:result.at};if(result.pulled){s.holdings=await store.list();if(s.holdings.some(h=>!s.quotes[h.code]))void refresh({silent:true});}}
      else s.cloud={state:result?.code==="HOLDINGS_AUTH_REQUIRED"||result?.code==="HOLDINGS_CLOUD_NOT_ENABLED"?"local":"error",message:result?.code||"",at:s.cloud.at};
      changed();
    }

    async function load(){
      if(s.loading)return;s.loading=true;
      try{
        s.holdings=await store.list();
        const cached=await store.getMeta("lastQuotes",null);
        if(cached?.quotes){s.quotes=cached.quotes;s.fetchedAt=cached.fetchedAt;}
        s.fees=Domain.normalizeFees(await store.getMeta("fees",{})||{});
        s.autoRefresh=(await store.getMeta("autoRefresh",true))!==false;
        s.loaded=true;
      }catch(error){s.quoteError=error.message||"無法讀取持股資料。";}
      finally{s.loading=false;changed();}
      if(s.holdings.length)void refresh({silent:true});
      void cloudSync();
    }
    async function refresh({silent=false}={}){
      if(!s.holdings.length||s.quoteState==="loading")return;
      s.quoteState="loading";if(!silent)s.quoteError="";changed();
      try{
        const result=await quotes.fetchQuotes(s.holdings.map(h=>h.code));
        s.quotes={...s.quotes,...result.quotes};s.fetchedAt=result.fetchedAt;s.quoteState="ok";s.quoteError="";
        await store.setMeta("lastQuotes",{quotes:s.quotes,fetchedAt:s.fetchedAt});
      }catch(error){s.quoteState="error";s.quoteError=error.message||"取得報價失敗。";}
      changed();
    }
    function schedule(){
      clearInterval(timer);timer=null;
      if(s.active&&s.autoRefresh)timer=setInterval(()=>{if(marketOpen(now())&&!globalThis.document?.hidden)void refresh({silent:true});},REFRESH_MS);
    }
    function setActive(active){
      if(active===s.active)return;s.active=active;
      if(active&&!s.loaded)void load();
      else if(active&&s.holdings.length&&(!s.fetchedAt||Date.now()-new Date(s.fetchedAt).getTime()>REFRESH_MS))void refresh({silent:true});
      schedule();
    }
    function summary(){return Domain.summarize(s.holdings,s.quotes,s.fees);}

    async function submit(form){
      const kind=form.dataset.holdingsForm,data=Object.fromEntries(new FormData(form).entries());
      if(kind==="holding"){
        try{
          const saved=await store.save(data,{id:s.edit?.id||undefined});
          s.holdings=await store.list();s.edit=null;s.draft=null;s.formError="";s.formField="";changed();
          if(!s.quotes[saved.code])void refresh({silent:true});
          void cloudSync();
        }catch(error){s.draft=data;s.formError=error.message;s.formField=error.field||"";changed();}
        return;
      }
      if(kind==="fees"){
        s.fees=Domain.normalizeFees({feeDiscount:Number(data.feeDiscount)/10||1,minFee:data.minFee});
        await store.setMeta("fees",{...s.fees});changed();
      }
    }
    async function action(name,id){
      if(name==="new"){s.edit={id:null};s.draft=null;s.formError="";s.deleteId=null;}
      else if(name==="edit"){s.edit={id};s.draft=null;s.formError="";s.deleteId=null;}
      else if(name==="cancel"){s.edit=null;s.draft=null;s.formError="";}
      else if(name==="delete"){s.deleteId=id;}
      else if(name==="delete-cancel"){s.deleteId=null;}
      else if(name==="delete-confirm"){await store.remove(id);s.holdings=await store.list();s.deleteId=null;void cloudSync();}
      else if(name==="cloud-sync")return cloudSync();
      else if(name==="refresh")return refresh();
      else if(name==="toggle-auto"){s.autoRefresh=!s.autoRefresh;await store.setMeta("autoRefresh",s.autoRefresh);schedule();}
      else if(name==="analyze")return analyze();
      changed();
    }
    async function analyze(){
      const sum=summary();
      if(!sum.pricedCount){s.ai={state:"error",summary:"",points:[],error:"需要至少一檔取得報價後才能分析。"};return changed();}
      s.ai={state:"loading",summary:"",points:[],error:""};changed();
      try{const result=await quotes.analyze(Domain.aiContext(sum));s.ai={state:"ok",summary:result.summary,points:result.points,error:""};}
      catch(error){s.ai={state:"error",summary:"",points:[],error:error.message||"AI 分析失敗。"};}
      changed();
    }

    function kpis(sum){
      const items=[["持股市值",twd(sum.marketValue),"",`${sum.pricedCount}／${sum.count} 檔有報價`],
        ["投入成本",twd(sum.pricedCost),"","含買進手續費"],
        ["未實現損益",signed(sum.unrealized),tone(sum.unrealized),`${pct(sum.unrealizedPct)}・已扣賣出費稅估算`],
        ["今日損益",signed(sum.dayChange),tone(sum.dayChange),pct(sum.dayChangePct)]];
      return `<div class="fh-kpis">${items.map(([label,value,cls,hint])=>`<article class="fh-kpi ${cls}"><small>${label}</small><strong>${value}</strong><span>${esc(hint)}</span></article>`).join("")}</div>`;
    }
    function form(){
      const row=s.edit?.id?s.holdings.find(h=>h.id===s.edit.id):null;
      const v=s.draft||{code:row?.code||"",shares:row?.shares??"",avgCost:row?.avgCost??"",name:row?.name||"",note:row?.note||""};
      const err=name=>s.formField===name?`<span class="fh-error">${esc(s.formError)}</span>`:"";
      return `<form class="finance-form-card fh-form" data-holdings-form="holding" novalidate><div class="finance-form-head"><div><span>${row?"編輯持股":"登錄持股"}</span><h2>${esc(row?`${row.name||row.code}`:"新增一檔股票")}</h2></div><button type="button" class="finance-link" data-holdings-action="cancel">取消</button></div>
        <div class="finance-form-grid">
          <label>股票代號<input name="code" required maxlength="7" inputmode="text" autocapitalize="characters" placeholder="2330" value="${esc(v.code??"")}">${err("code")}</label>
          <label>持有股數<input name="shares" required inputmode="numeric" placeholder="1000（1 張＝1000 股）" value="${esc(v.shares??"")}">${err("shares")}</label>
          <label>平均成本（每股，含手續費）<input name="avgCost" required inputmode="decimal" placeholder="598.5" value="${esc(v.avgCost??"")}">${err("avgCost")}</label>
          <label>名稱（選填，抓到報價會自動帶入）<input name="name" maxlength="40" value="${esc(v.name??"")}"></label>
          <label class="fh-wide">備註（選填，只存本機）<input name="note" maxlength="200" value="${esc(v.note??"")}"></label>
        </div>${s.formError&&!s.formField?`<p class="finance-form-error">${esc(s.formError)}</p>`:""}
        <footer><button type="button" class="finance-button" data-holdings-action="cancel">取消</button><button class="finance-button primary">儲存持股</button></footer></form>`;
    }
    function rows(sum){
      if(!sum.count)return `<div class="finance-empty"><h2>還沒有持股</h2><p>按「＋ 登錄持股」輸入股票代號、股數與平均成本，系統會抓即時股價幫你算損益。</p></div>`;
      return `<div class="fh-table" role="table" aria-label="持股明細"><div class="fh-tr fh-th" role="row"><span role="columnheader">股票</span><span role="columnheader">股數／均價</span><span role="columnheader">現價</span><span role="columnheader">市值</span><span role="columnheader">損益</span><span role="columnheader">權重</span><span role="columnheader"></span></div>
        ${sum.rows.slice().sort((a,b)=>(b.marketValue||0)-(a.marketValue||0)||a.code.localeCompare(b.code)).map(r=>{
          const confirm=s.deleteId===r.id;
          return `<div class="fh-tr" role="row">
          <span role="cell" class="fh-name"><b>${esc(r.name)}</b><small>${esc(r.code)}${r.etf?" · ETF":""}${r.market==="otc"?" · 上櫃":""}</small></span>
          <span role="cell" data-label="股數／均價">${num(r.shares,0)} 股<small>均 ${num(r.avgCost,4)}</small></span>
          <span role="cell" data-label="現價" class="${r.hasQuote?tone(r.dayChange):""}">${r.hasQuote?`${num(r.price,2)}<small>${pct(r.dayChangePct)}${r.priceSource!=="last"?` · ${sourceLabel[r.priceSource]||""}`:""}</small>`:`<em>無報價</em>`}</span>
          <span role="cell" data-label="市值">${r.hasQuote?twd(r.marketValue):"—"}<small>成本 ${twd(r.cost)}</small></span>
          <span role="cell" data-label="損益" class="${r.hasQuote?tone(r.unrealized):""}">${r.hasQuote?`${signed(r.unrealized)}<small>${pct(r.unrealizedPct)}</small>`:"—"}</span>
          <span role="cell" data-label="權重">${r.weight==null?"—":`${num(r.weight,1)}%<i class="fh-bar" style="--w:${Math.min(100,r.weight)}%"></i>`}</span>
          <span role="cell" class="fh-actions">${confirm?`<button class="finance-button danger" data-holdings-action="delete-confirm" data-id="${esc(r.id)}">確認刪除</button><button class="finance-button" data-holdings-action="delete-cancel">取消</button>`:`<button class="finance-link" data-holdings-action="edit" data-id="${esc(r.id)}">編輯</button><button class="finance-link fh-del" data-holdings-action="delete" data-id="${esc(r.id)}">刪除</button>`}</span>
        </div>`;}).join("")}</div>`;
    }
    function insightCard(sum){
      const list=Domain.insights(sum);
      const ai=s.ai;
      return `<section class="finance-section fh-insights"><div class="finance-section-head"><div><small>PORTFOLIO NOTES</small><h2>持股觀察</h2></div><button class="finance-button" data-holdings-action="analyze" ${ai.state==="loading"||!sum.pricedCount?"disabled":""}>${ai.state==="loading"?"AI 分析中…（本機模型約 30–90 秒）":"✦ AI 分析摘要"}</button></div>
        ${list.length?`<ul class="fh-notes">${list.map(i=>`<li class="${i.level}">${esc(i.text)}</li>`).join("")}</ul>`:`<p class="fh-muted">登錄持股並取得報價後，這裡會整理集中度與損益重點。</p>`}
        ${ai.state==="ok"?`<div class="fh-ai"><b>本機 AI 摘要</b><p>${esc(ai.summary)}</p>${ai.points.length?`<ul>${ai.points.map(p=>`<li>${esc(p)}</li>`).join("")}</ul>`:""}</div>`:""}
        ${ai.state==="error"?`<p class="fh-ai-error" role="alert">${esc(ai.error)}</p>`:""}
        <p class="fh-muted">AI 只根據上面的數字做描述性整理，不提供買賣建議；送出的資料僅限代號、股數、成本與損益，不含備註，且只送到這台電腦的 Finance AI Gateway。</p></section>`;
    }
    function feeCard(){
      const f=s.fees;
      return `<details class="finance-section fh-fees"><summary>手續費與稅率設定（損益估算用）</summary><form data-holdings-form="fees" class="fh-fee-form">
        <label>手續費折數<input name="feeDiscount" inputmode="decimal" value="${esc(num(f.feeDiscount*10,2))}"><small>例如 6 折填 6，無折扣填 10</small></label>
        <label>最低手續費（元）<input name="minFee" inputmode="numeric" value="${esc(f.minFee)}"></label>
        <button class="finance-button">儲存</button></form>
        <p class="fh-muted">手續費率 0.1425%；證交稅一般股票 0.3%、代號 00 開頭 ETF 0.1%。未實現損益＝市值 − 賣出手續費 − 證交稅 − 成本，為估算值。</p></details>`;
    }
    function cloudBadge(){
      const c=s.cloud,labels={off:"",idle:"雲端：準備中",syncing:"雲端：同步中…",ok:`雲端：已同步 ${timeLabel(c.at)}`,local:"",error:""};
      const text=c.state==="local"||c.state==="error"?(messages[c.message]||"雲端同步失敗"):labels[c.state];
      if(!text)return "";
      return `<span class="fh-cloud ${c.state}">${esc(text)}${c.state==="error"?` <button class="finance-link" data-holdings-action="cloud-sync">重試</button>`:""}</span>`;
    }
    function render(){
      if(!s.loaded)return `<div class="finance-page-head"><div><span>HOLDINGS</span><h2>即時持股</h2></div></div><div class="finance-section"><p>讀取持股中…</p></div>`;
      const sum=summary();
      const quotedAt=sum.rows.map(r=>r.quotedAt).filter(Boolean).sort().pop();
      const status=s.quoteState==="loading"?"更新報價中…":s.quoteState==="error"?s.quoteError:s.fetchedAt?`成交時間 ${timeLabel(quotedAt)}・更新於 ${timeLabel(s.fetchedAt)}${marketOpen(now())?" · 盤中":" · 非交易時段"}`:"尚未取得報價";
      return `<div class="finance-page-head"><div><span>HOLDINGS · TWSE / TPEx</span><h2>即時持股</h2></div><div class="fh-head-actions"><button class="finance-button" data-holdings-action="refresh" ${s.quoteState==="loading"||!sum.count?"disabled":""}>↻ 更新報價</button><button class="finance-button primary" data-holdings-action="new">＋ 登錄持股</button></div></div>
        <div class="fh-status ${s.quoteState}" role="status"><span>${esc(status)}</span>${cloudBadge()}<button class="finance-link" data-holdings-action="toggle-auto">${s.autoRefresh?"盤中自動更新：開":"盤中自動更新：關"}</button></div>
        ${s.edit?form():""}
        ${sum.count?kpis(sum):""}
        <section class="finance-section fh-list"><div class="finance-section-head"><div><small>POSITIONS</small><h2>持股明細</h2></div></div>${rows(sum)}</section>
        ${insightCard(sum)}${feeCard()}
        <p class="fh-muted fh-foot">報價來源：臺灣證券交易所基本市況報導（公開資訊，可能有數秒延遲）。登入後持股（代號、名稱、股數、成本）會同步到你的私人 Supabase，供 ChatGPT 理財 MCP 唯讀查詢；備註只留在本機。</p>`;
    }
    return Object.freeze({render,submit,action,setActive,load,refresh,state:()=>s});
  }
  return Object.freeze({create,marketOpen});
});
