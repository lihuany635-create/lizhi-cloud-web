/* Finance owns this workspace UI. Persistence and calculations stay in FinanceStorage/FinanceDomain. */
const FinanceHome=(()=>{
  "use strict";
  const ui={view:"overview",loaded:false,loading:false,accounts:[],cards:[],categories:[],transactions:[],settings:[],backgrounds:[],error:"",notice:"",edit:null,draft:null,aiDraftApplied:null,ai:{input:"",loading:false,status:"idle",models:[],result:null,validation:null,phase3:null,committed:null,dryRun:null,error:"",controller:null,jobStatus:""},advanced:{enabled:true,query:null,message:"",busy:false},voice:{supported:false,status:"idle",interim:"",error:""},sync:{state:"idle",lastSyncedAt:null,error:null,pending:0,deferred:0},ruleMemory:{rules:[],state:"local",error:""},host:{instance:null,state:null,availability:null,error:""},draftTestInput:'{\n  "version": 1,\n  "type": "expense",\n  "amount": 120,\n  "date": "2026-09-20",\n  "category": "餐飲",\n  "account": "現金",\n  "note": "午餐",\n  "source": "manual-test"\n}',draftTestResult:null,draftTestValidation:null,draftTestDryRun:null,draftTestError:"",modal:null,filters:{period:"month",start:"",end:"",type:"",query:""},importPreview:null,backgroundUrl:"",backgroundUrls:new Map(),lastFocus:null};
  ui.budget={month:FinanceBudgetUi.taipeiMonth(),rows:[],busy:false,error:"",editScope:"total",deleteId:null,ownerId:null,syncState:"local",syncMessage:"",syncing:false,defaults:[],defaultsOwner:null,defaultsState:"idle",defaultsMessage:""};
  ui.goals={month:FinanceUiModel.localMonth(),state:"candidate_only",
    report:null,rows:[],plan:null,ownerId:null,loading:false,error:"",loadedAt:0};
  const queryParams=new URLSearchParams(location.search);
  const draftTestEnabled=queryParams.get("draftTest")==="1";
  const aiAutoEntryEnabled=false;
  const aiHostMode=queryParams.get("aiHost")==="1";
  const productionJobBridge=location.hostname==="lihuany635-create.github.io";
  let financeIdentityEpoch=0,financeOwnerId=globalThis.LizhiAuth?.user?.id||null;
  let hostStatusTimer=null,hostStatusEventsInstalled=false,hostLaunchTimers=[],voiceController=null,voiceLifecycleInstalled=false;
  const financeSync=FinanceSync.create({storage:FinanceStorage});
  // Holdings live in their own IndexedDB and sync owner-only to lizhi_finance_holdings (read by the ChatGPT finance MCP); quotes come from the owner-only Edge proxy.
  const holdingsStore=FinanceHoldingsStore.create();
  const holdings=FinanceHoldingsUi.create({store:holdingsStore,quotes:FinanceHoldingsQuotes,cloud:FinanceHoldingsCloudSync.create({store:holdingsStore,settings:FinanceHoldingsCloudSync.createSettingsSync({store:holdingsStore})}),onChange:()=>{
    if(ui.view==="holdings")update();
    if(ui.view==="overview"){
      const target=document.querySelector("[data-finance-overview-stats]");
      if(target)target.innerHTML=stats(true);
    }
  }});
  // Explicit rollout gate. Never enable before the owner approves the production
  // budgets table, real OAuth/RLS and cross-device acceptance.
  const budgetCloudEnabled=true;
  const budgetSync=FinanceBudgetSync.create();
  const goalsClient=FinanceGoalsBrowserClient.create();
  const ruleMemoryStore=FinanceRuleMemoryStore.create({settings:FinanceStorage.settings});
  const ruleMemorySync=FinanceRuleMemorySync.create({localStore:ruleMemoryStore});
  const financeCommitController=FinanceCommitController.createFinanceCommitController({createTransaction:async payload=>{const transaction=await FinanceStorage.transactions.create(payload);financeSync.schedule();return transaction;}});
  const advancedSession=FinanceSessionContext.create({sessionId:`finance-${Date.now()}`});
  const advancedBasket=FinanceReviewBasket.create({session:advancedSession,commitCandidate:async candidate=>{const payload=FinanceCommitPayload.buildFinanceCommitPayload(candidate.validation);const transaction=await FinanceStorage.transactions.create(payload);financeSync.schedule();return transaction;}});
  financeSync.subscribe(state=>{ui.sync=state;if(ui.loaded&&ui.view!=="goals")update();});
  ruleMemorySync.subscribe(state=>{ui.ruleMemory.state=state.state;ui.ruleMemory.error=state.error?.message||"";if(ui.loaded&&ui.view!=="goals")update();});
  const builtInBackgrounds=Object.freeze([{id:"aurora",name:"極光湖泊",className:"aurora"},{id:"forest",name:"靜謐森林",className:"forest"},{id:"sky",name:"晨光天空",className:"sky"},{id:"city",name:"暮色城市",className:"city"},{id:"minimal",name:"極簡漸層",className:"minimal"}]);
  const transactionIcons={income:"↗",expense:"↘",transfer:"⇄",credit_card_purchase:"◇",credit_card_payment:"✓"};
  const esc=value=>String(value??"").replace(/[&<>'"]/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"})[char]);
  const byId=(rows,id)=>rows.find(row=>row.id===id),mapById=rows=>new Map(rows.map(row=>[row.id,row]));
  const setting=(key,fallback)=>ui.settings.find(row=>row.key===key)?.value??fallback;
  const aiSettings=()=>({provider:"finance-gateway",baseUrl:setting("aiGatewayUrl",FinanceAIGatewayConnector.DEFAULT_SETTINGS.baseUrl),timeout:Number(setting("aiGatewayTimeout",FinanceAIGatewayConnector.DEFAULT_SETTINGS.timeout))});
  const localGatewaySettings=()=>({...aiSettings(),baseUrl:"http://127.0.0.1:4181"});
  const activeAiConnector=()=>productionJobBridge?FinanceAIJobConnector:FinanceAIGatewayConnector;
  const activeAiSettings=()=>productionJobBridge?FinanceAIJobConnector.DEFAULT_SETTINGS:aiSettings();
  const aiReferences=()=>({accounts:ui.accounts,categories:ui.categories,creditCards:ui.cards});
  const money=(value,currency=setting("baseCurrency","TWD"))=>{try{return new Intl.NumberFormat(setting("locale","zh-TW"),{style:"currency",currency,maximumFractionDigits:0}).format(value||0);}catch{return `${setting("baseCurrency","TWD")} ${Number(value||0).toLocaleString()}`;}};
  const accountTypes={cash:"現金",bank:"銀行",postal:"郵局",ewallet:"電子支付",other:"其他"};
  const transactionTypes={income:"收入",expense:"支出",transfer:"轉帳",credit_card_purchase:"信用卡消費",credit_card_payment:"信用卡繳款"};
  const activeAccounts=()=>ui.accounts.filter(row=>!row.archived&&!row.deletedAt),activeCards=()=>ui.cards.filter(row=>!row.archived),activeCategories=type=>ui.categories.filter(row=>!row.archived&&(!type||row.type===type));
  const balance=account=>FinanceDomain.calculateAccountBalance(account,ui.transactions),outstanding=card=>FinanceDomain.calculateCreditCardOutstanding(card.id,ui.transactions),month=()=>FinanceUiModel.localMonth();
  const formEdit=(kind,id="")=>{ui.edit={kind,id};ui.draft=null;ui.aiDraftApplied=null;ui.modal=null;};
  function scheduleLoad(){if(!ui.loaded&&!ui.loading)queueMicrotask(load);}
  async function readBudgets(){
    // Fail closed while the owner is being verified. Never display the prior user's list.
    ui.budget.rows=[];ui.budget.ownerId=null;
    try{
      const ownerId=await FinanceBudgetOwner.requireOwner();
      const rows=await FinanceBudgetLocalStore.list({includeDeleted:true});
      if(await FinanceBudgetOwner.requireOwner()!==ownerId)throw new Error("BUDGET_OWNER_CHANGED");
      if(ui.budget.defaultsOwner&&ui.budget.defaultsOwner!==ownerId){
        ui.budget.defaults=[];ui.budget.defaultsOwner=null;
        ui.budget.defaultsState="idle";ui.budget.defaultsMessage="";
      }
      ui.budget.ownerId=ownerId;ui.budget.rows=rows;ui.budget.error="";
    }catch(error){ui.budget.rows=[];ui.budget.ownerId=null;
      ui.budget.defaults=[];ui.budget.defaultsOwner=null;ui.budget.defaultsState="auth_required";
      ui.budget.error="預算未通過本人驗證，已隱藏本機預算："+String(error?.code||error?.message||"請重新登入");}
  }
  async function loadBudgetDefaults({force=false}={}){
    const owner=ui.budget.ownerId;
    if(!budgetCloudEnabled||!owner){ui.budget.defaults=[];ui.budget.defaultsState="auth_required";return;}
    if(!force&&ui.budget.defaultsOwner===owner&&ui.budget.defaultsState==="synced")return;
    ui.budget.defaultsState="loading";
    try{
      const rows=await FinanceBudgetDefaults.list();
      if(ui.budget.ownerId!==owner||await FinanceBudgetOwner.requireOwner()!==owner)
        throw new Error("BUDGET_IDENTITY_CHANGED");
      ui.budget.defaults=rows;ui.budget.defaultsOwner=owner;
      ui.budget.defaultsState="synced";ui.budget.defaultsMessage="";
    }catch(error){
      ui.budget.defaults=[];ui.budget.defaultsOwner=null;ui.budget.defaultsState="error";
      ui.budget.defaultsMessage="未來月份預設載入失敗，請確認網路與登入。";
    }finally{if(ui.loaded)update();}
  }
  async function loadGoals({force=false}={}){
    if(ui.goals.loading||!force&&ui.goals.state==="synced")return;
    ui.goals.loading=true;ui.goals.state="pending";ui.goals.error="";
    ui.goals.report=null;ui.goals.rows=[];ui.goals.plan=null;
    const month=ui.goals.month;
    try{
      const verified=await FinanceBudgetOwner.requireOwner();
      const report=await goalsClient.readMonth(month);
      if(month!==ui.goals.month||await FinanceBudgetOwner.requireOwner()!==verified)
        throw new Error("GOALS_IDENTITY_CHANGED");
      ui.goals.ownerId=verified;ui.goals.report=report;
      ui.goals.rows=report.goals||[];ui.goals.plan=report.plan||null;
      ui.goals.state="synced";ui.goals.loadedAt=Date.now();
    }catch(error){
      ui.goals.report=null;ui.goals.rows=[];ui.goals.plan=null;ui.goals.ownerId=null;
      ui.goals.loadedAt=0;ui.goals.error=String(error?.code||"GOALS_REMOTE_UNAVAILABLE");
      ui.goals.state=ui.goals.error.includes("AUTH")||ui.goals.error.includes("IDENTITY")
        ?"auth_required":"error";
    }finally{ui.goals.loading=false;if(ui.loaded)update();}
  }
  async function readAll(){
    const identityEpoch=financeIdentityEpoch;
    const rows=await Promise.all([
      FinanceStorage.accounts.list({includeDeleted:true}),FinanceStorage.creditCards.list(),FinanceStorage.categories.list(),
      FinanceStorage.transactions.list(),FinanceStorage.settings.list(),FinanceStorage.backgrounds.list(),ruleMemoryStore.list()
    ]);
    if(identityEpoch!==financeIdentityEpoch)throw new Error("FINANCE_IDENTITY_CHANGED");
    [ui.accounts,ui.cards,ui.categories,ui.transactions,ui.settings,ui.backgrounds,ui.ruleMemory.rules]=rows;
    await readBudgets();if(budgetCloudEnabled)await loadBudgetDefaults();
    syncBackgroundUrls();applyBackground();
  }
  async function load(){ui.loading=true;update();try{await readAll();ui.loaded=true;ui.error="";}catch(error){console.error("Finance load failed",error);ui.error=FinanceUiModel.userError(error);}finally{ui.loading=false;update();if(ui.loaded){if(productionJobBridge){void syncFinance({silent:true});installFinanceAutoSync();void syncRuleMemory({silent:true});
        if(budgetCloudEnabled)void syncBudgetNow();}if(aiHostMode)void startBrowserHost();else if(productionJobBridge)startHostStatusRefresh();else void refreshOllamaStatus({silent:true});}}}
  async function reload(message=""){try{await readAll();ui.loaded=true;ui.error="";ui.notice=message;}catch(error){console.error("Finance refresh failed",error);ui.error=FinanceUiModel.userError(error);}update();}
  // Pull other devices' changes while the page stays open: on return to the tab,
  // window focus, reconnect, bfcache restore and every minute while visible.
  // Quiet syncs never re-render while a form or modal is being edited.
  const FINANCE_AUTO_SYNC_MIN_GAP_MS=15000,FINANCE_AUTO_SYNC_INTERVAL_MS=60000;
  let financeAutoSyncInstalled=false,financeAutoSyncAt=0;
  function financeUserEditing(){const root=document.querySelector("[data-finance-root]"),active=document.activeElement;return Boolean(ui.modal)||Boolean(root&&active&&root.contains(active)&&active.matches("input,textarea,select,[contenteditable]"));}
  async function autoSyncFinance(){
    if(document.visibilityState!=="visible"||navigator.onLine===false||!document.querySelector("[data-finance-root]"))return null;
    const now=Date.now();if(now-financeAutoSyncAt<FINANCE_AUTO_SYNC_MIN_GAP_MS)return null;financeAutoSyncAt=now;
    const result=await financeSync.sync({quiet:true});
    if(result?.ok&&result.applied){await readAll();if(ui.loaded&&ui.view!=="goals"&&!financeUserEditing())update();}
    return result;
  }
  function installFinanceAutoSync(){
    if(financeAutoSyncInstalled)return;financeAutoSyncInstalled=true;financeAutoSyncAt=Date.now();
    const trigger=()=>void autoSyncFinance();
    document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")trigger();});
    addEventListener("focus",trigger);addEventListener("online",trigger);addEventListener("pageshow",event=>{if(event.persisted)trigger();});
    setInterval(trigger,FINANCE_AUTO_SYNC_INTERVAL_MS);
  }
  async function syncFinance({silent=false}={}){const result=await financeSync.sync();if(result?.ok&&result.applied)await readAll();if(!silent){if(result?.ok)ui.notice=result.deferred?"帳本已同步；部分交易等待參照資料。":"帳本已完成雲端同步。";else ui.error=result?.error?.message||"本機帳本已保留，雲端同步暫時失敗。";}update();return result;}
  async function syncRuleMemory({silent=false}={}){const result=await ruleMemorySync.sync();if(result?.ok)ui.ruleMemory.rules=await ruleMemoryStore.list();if(!silent){if(result?.ok)ui.notice="已確認規則已同步。";else ui.error=result?.error?.message||"已確認規則保留在本機，雲端同步暫時失敗。";}update();return result;}
  // Keep unsubmitted Goals values only while the same owner's cloud snapshot
  // remains current. Never persist drafts or restore across auth/month changes.
  function goalsRevision(){return ui.goals.state==="synced"&&ui.goals.ownerId
    ?String(ui.goals.ownerId)+":"+String(ui.goals.loadedAt):"";}
  function captureGoalsDraft(root){
    const revision=goalsRevision();
    if(ui.view!=="goals"||!revision||root.dataset.goalsRevision!==revision)return null;
    const active=document.activeElement;
    const forms=[...root.querySelectorAll('[data-goals-form]')].map(form=>({
      type:form.dataset.goalsForm,
      fields:[...form.elements].filter(el=>el.name&&el.type!=="file")
        .map(el=>({name:el.name,type:el.type,value:el.value,checked:el.checked}))
    }));
    const selected=active?.closest?.('[data-goals-form]');
    const focused=selected?{
      type:selected.dataset.goalsForm,name:active.name,
      start:typeof active.selectionStart==="number"?active.selectionStart:null,
      end:typeof active.selectionEnd==="number"?active.selectionEnd:null
    }:null;
    return {revision,forms,focused};
  }
  function restoreGoalsDraft(root,draft){
    if(!draft||draft.revision!==goalsRevision()||ui.view!=="goals")return false;
    const targets=new Map();
    for(const entry of draft.forms){
      const form=[...root.querySelectorAll('[data-goals-form]')]
        .find(node=>node.dataset.goalsForm===entry.type);
      if(!form)continue;
      for(const field of entry.fields){
        const input=[...form.elements].find(node=>node.name===field.name&&node.type===field.type);
        if(!input||input.disabled)continue;
        if(field.type==="checkbox"||field.type==="radio")input.checked=field.checked;
        else input.value=field.value;
        targets.set(entry.type+":"+entry.name,input);
      }
    }
    if(draft.focused){
      const target=targets.get(draft.focused.type+":"+draft.focused.name);
      if(target&&target.isConnected){
        target.focus({preventScroll:true});
        if(draft.focused.start!==null&&typeof target.setSelectionRange==="function")
          try{target.setSelectionRange(draft.focused.start,draft.focused.end)}catch{}
      }
    }
    return true;
  }
  function update(){
    const root=document.querySelector("[data-finance-root]");
    if(!root)return;
    const oldView=root.dataset.financeView;
    const sameView=oldView===ui.view;
    const oldScroll=sameView?root.querySelector(".finance-stage")?.scrollTop||0:0;
    const goalDraft=captureGoalsDraft(root);
    const currentInput=root.querySelector('[data-finance-form="ai-quick"] textarea[name="aiText"]');
    const restoreInput=currentInput&&document.activeElement===currentInput
      ?{focused:true,start:currentInput.selectionStart,end:currentInput.selectionEnd,
        direction:currentInput.selectionDirection}:null;
    if(currentInput)ui.ai.input=currentInput.value;
    root.innerHTML=content();
    root.dataset.financeView=ui.view;
    root.dataset.goalsRevision=goalsRevision();
    if(sameView){const stage=root.querySelector(".finance-stage");if(stage)stage.scrollTop=oldScroll;}
    applyBackground();
    // Restore immediately: a second sync event can re-render before microtasks run.
    const restoredGoals=restoreGoalsDraft(root,goalDraft);
    queueMicrotask(()=>{
      if(restoredGoals)return;
      if(restoreInput){
        const nextInput=root.querySelector('[data-finance-form="ai-quick"] textarea[name="aiText"]');
        if(nextInput&&!nextInput.disabled){
          nextInput.focus({preventScroll:true});
          nextInput.setSelectionRange(restoreInput.start,restoreInput.end,restoreInput.direction||"none");
        }
      }else if(ui.modal)document.querySelector('.finance-modal [autofocus],.finance-modal button,.finance-modal input')?.focus();
    });
  }
  const voiceActive=()=>["starting","listening","processing"].includes(ui.voice.status);
  function voiceButtonLabel(){if(ui.voice.status==="starting")return"準備麥克風…";if(ui.voice.status==="listening")return"■ 停止聶聽";if(ui.voice.status==="processing")return"整理語音…";return"🎙 語音輸入";}
  function updateVoiceIndicators(){
    for(const card of document.querySelectorAll("[data-finance-voice-root]")){
      const button=card.querySelector('[data-finance-action="toggle-voice"]'),interim=card.querySelector("[data-finance-voice-interim]"),error=card.querySelector("[data-finance-voice-error]"),unsupported=card.querySelector("[data-finance-voice-unsupported]"),submit=card.querySelector("[data-finance-ai-submit]");
      if(button){button.textContent=voiceButtonLabel();button.disabled=!ui.voice.supported||ui.ai.loading||ui.voice.status==="processing";button.classList.toggle("listening",voiceActive());button.setAttribute("aria-pressed",String(voiceActive()));}
      if(interim){interim.textContent=ui.voice.interim?`聽到：${ui.voice.interim}`:"";interim.hidden=!ui.voice.interim;}
      if(error){error.textContent=ui.voice.error;error.hidden=!ui.voice.error;}
      if(unsupported)unsupported.hidden=ui.voice.supported;
      if(submit)submit.disabled=voiceActive();
    }
  }
  function appendVoiceTranscript(transcript){
    const input=document.querySelector('[data-finance-form="ai-quick"] textarea[name="aiText"]'),current=input?.value??ui.ai.input;
    ui.ai.input=FinanceVoiceInput.appendTranscript(current,transcript).slice(0,300);ui.voice.interim="";ui.voice.error="";
    if(input){input.value=ui.ai.input;input.focus({preventScroll:true});input.setSelectionRange(ui.ai.input.length,ui.ai.input.length);}
    updateVoiceIndicators();
  }
  function ensureVoiceController(){
    if(voiceController||typeof FinanceVoiceInput==="undefined")return voiceController;
    voiceController=FinanceVoiceInput.create({lang:"zh-TW",continuous:false,interimResults:true,onState:state=>{ui.voice.supported=state.supported;ui.voice.status=state.status;if(state.status==="idle")ui.voice.interim="";updateVoiceIndicators();},onInterim:text=>{ui.voice.interim=text;updateVoiceIndicators();},onFinal:appendVoiceTranscript,onError:error=>{ui.voice.error=error.message;updateVoiceIndicators();}});
    ui.voice.supported=voiceController.supported;ui.voice.status=voiceController.getState().status;
    if(!voiceLifecycleInstalled){voiceLifecycleInstalled=true;document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden"&&voiceActive())voiceController?.cancel();});addEventListener("pagehide",destroyVoiceController);}
    return voiceController;
  }
  function toggleVoiceInput(){if(ui.ai.loading)return;const controller=ensureVoiceController();if(!controller?.supported)return;if(voiceActive()){controller.stop();return;}ui.voice.error="";ui.voice.interim="";controller.start();updateVoiceIndicators();}
  function destroyVoiceController(){voiceController?.destroy();voiceController=null;ui.voice.status="idle";ui.voice.interim="";}
  function syncBackgroundUrls(){const ids=new Set(ui.backgrounds.map(row=>row.id));for(const [id,url] of ui.backgroundUrls)if(!ids.has(id)){URL.revokeObjectURL(url);ui.backgroundUrls.delete(id);}for(const row of ui.backgrounds)if(row.imageBlob&&!ui.backgroundUrls.has(row.id))ui.backgroundUrls.set(row.id,URL.createObjectURL(row.imageBlob));}
  function backgroundPrefs(){return {theme:setting("backgroundTheme","aurora"),blur:setting("backgroundBlur",false)===true,overlay:setting("backgroundOverlay","medium")};}
  function applyBackground(){const root=document.querySelector("[data-finance-root]");if(!root)return;const active=ui.backgrounds.find(row=>row.active&&row.imageBlob),prefs=backgroundPrefs();root.dataset.backgroundTheme=active?"user":prefs.theme;root.dataset.overlay=prefs.overlay;root.dataset.blur=String(prefs.blur);if(active){ui.backgroundUrl=ui.backgroundUrls.get(active.id)||"";root.style.setProperty("--finance-user-background",`url("${ui.backgroundUrl}")`);}else{ui.backgroundUrl="";root.style.removeProperty("--finance-user-background");}}
  const field=(name,label,input,error=true)=>`<label>${label}${input}${error?`<span data-error="${name}"></span>`:""}</label>`;
  const options=(rows,value,label=row=>row.name,blank="")=>{const renderLabel=typeof label==="function"?label:row=>row[label];return `${blank?`<option value="">${esc(blank)}</option>`:""}${rows.map(row=>`<option value="${esc(row.id)}" ${row.id===value?"selected":""}>${esc(renderLabel(row))}</option>`).join("")}`;};
  function nav(){const items=[["overview","⌂","總覽"],["transactions","記","記帳"],["accounts","戶","帳戶"],["cards","卡","信用卡"],["categories","類","分類"],["reports","圖","報表"],["holdings","股","持股"],["budgets","預","預算"],["goals","目","目標"],["settings","⚙","設定"]];return `<nav class="finance-tabs" aria-label="理財管家功能">${items.map(([view,icon,label])=>`<button class="finance-tab ${ui.view===view?"active":""}" data-finance-view="${view}" ${ui.view===view?'aria-current="page"':""}><i aria-hidden="true">${icon}</i><span>${label}</span></button>`).join("")}</nav>`;}
  function syncStatusLabel(){if(ui.sync.state==="syncing")return"帳本同步中";if(ui.sync.state==="pending")return"等待雲端同步";if(ui.sync.state==="synced")return"帳本已同步";if(ui.sync.state==="error")return"同步暫時失敗";return productionJobBridge?"本機優先帳本":"本機離線帳本";}
  function rail(){return `<aside class="finance-rail"><button class="finance-rail-brand" data-route="home" aria-label="返回立之雲端庫"><b>立</b><span>立之雲端庫<small>FINANCE</small></span></button>${nav()}<div class="finance-rail-status ${esc(ui.sync.state)}" data-finance-sync-status><i></i><span>${esc(syncStatusLabel())}</span>${ui.sync.state==="error"?`<button data-finance-action="retry-finance-sync">重試</button>`:""}</div></aside>`;}
  function header(){return `<header class="finance-header"><div><div class="finance-eyebrow">PERSONAL FINANCE CONTROL CENTER</div><h1 id="finance-title">理財管家</h1><p>記錄日常・掌握財務・實現更好的自己</p></div><div class="finance-header-actions"><span class="finance-month">${esc(month())}</span><button class="finance-icon-button" data-finance-action="open-backgrounds" aria-label="更換背景">▧ <span>更換背景</span></button><button class="finance-icon-button" data-finance-view="settings" aria-label="開啟設定">⚙</button></div></header>`;}
  function mobileSyncAlert(){
    if(!productionJobBridge||!["pending","syncing","error"].includes(ui.sync.state))return "";
    const message=ui.sync.state==="error"?"本機帳本已保留，雲端同步暫時失敗。":ui.sync.state==="syncing"?"帳本同步中…":"資料已保留在本機，等待雲端同步。";
    return `<div class="finance-alert ${ui.sync.state==="error"?"error":"success"} finance-mobile-sync-alert" role="${ui.sync.state==="error"?"alert":"status"}"><span>${message}</span>${ui.sync.state==="error"?`<button class="finance-sync-retry" data-finance-action="retry-finance-sync">重試</button>`:""}</div>`;
  }
  function alerts(){return `${mobileSyncAlert()}${ui.error?`<div class="finance-alert error" role="alert">${esc(ui.error)} <button data-finance-action="dismiss-alert" aria-label="關閉">×</button></div>`:""}${ui.notice?`<div class="finance-alert success" role="status">${esc(ui.notice)} <button data-finance-action="dismiss-alert" aria-label="關閉">×</button></div>`:""}`;}
  const pageHead=(eyebrow,title,action="")=>`<div class="finance-page-head"><div><span>${eyebrow}</span><h2>${title}</h2></div>${action}</div>`;
  function loading(){return `<div class="finance-empty" role="status"><span class="finance-loader"></span><h2>正在開啟本機帳本</h2><p>資料只從這台裝置讀取。</p></div>`;}
  function empty(title,text,action=""){return `<div class="finance-empty"><h2>${title}</h2><p>${text}</p>${action}</div>`;}
  function stats(includeAssets=false){
    const income=FinanceDomain.calculateMonthlyIncome(ui.transactions,month()),expense=FinanceDomain.calculateMonthlyExpense(ui.transactions,month()),payments=FinanceDomain.calculateMonthlyCreditCardPayments(ui.transactions,month()),net=income-expense;
    const monthly=[["本月收入",income,"income","↗ 收入"],["本月消費支出",expense,"expense","不含卡費繳款"],["本月卡費繳款",payments,"wallet","獨立現金流"],["本月結餘",net,net<0?"expense":"balance","收入 − 消費支出"]];
    let items=monthly,foreign=null;
    if(includeAssets){
      const valuation=holdings.assetValuation(),state=holdings.state();
      const {accountAssets,holdingAssets,assets,liabilities,netWorth,status}=FinanceDomain.calculateAssetOverview(ui.accounts.filter(a=>(a.currency||"TWD")==="TWD"),ui.cards.filter(c=>(c.currency||"TWD")==="TWD"),ui.transactions,valuation,"TWD");
      foreign=FinanceDomain.calculateAssetBreakdown(ui.accounts,ui.transactions,valuation||{marketValue:0});
      const hints={currency:"持股是新台幣，未換匯不併計",unavailable:state.loading?"載入持股中，暫未併計":"持股未能載入，暫未併計",unpriced:"持股無報價，未併計",empty:"尚無持股",partial:`部分估值：${valuation?.pricedCount}／${valuation?.count} 檔有報價`,complete:"依最新可用報價與匯率"};
      const quoteWarning=holdingAssets!==null&&state.quoteError?"；部分報價可能為上次取得":"";
      const syncWarning=["error","conflict"].includes(state.cloud.state);
      const isPartial=["unavailable","unpriced","partial","currency"].includes(status)||syncWarning;
      items=[["總資產（TWD）",assets,"wallet",isPartial?"部分估值，詳見持股市值":"計入帳戶餘額與持股市值"],["帳戶資產（TWD）",accountAssets,"wallet","投資帳戶只列現金；手動估值帳戶勿重複納入"],["持股市值（TWD）",status==="empty"?0:holdingAssets,"balance",hints[status]+quoteWarning+(syncWarning?"；持股同步未完成":"")],["信用卡未繳",liabilities,"expense","卡片負債"],["淨資產",netWorth,netWorth<0?"expense":"balance",isPartial?"部分估值 − 卡片負債":"資產 − 卡片負債"],...monthly];
    }
    return `<div class="finance-stats ${includeAssets?"expanded":""}">${items.map(([label,value,kind,hint],index)=>`<article class="finance-kpi ${kind}"><div><small>${label}</small><span>${esc(hint)}</span></div><strong>${value===null?"—":money(value,includeAssets&&index<5?"TWD":setting("baseCurrency","TWD"))}</strong></article>`).join("")}</div>${foreign?.foreignCurrencies.length?`<p class="finance-help">外幣帳戶另列：${foreign.foreignCurrencies.map(c=>esc(c)+" "+esc(money(foreign.accountsByCurrency[c],c))).join("；")}（未換匯，不併入 TWD 總額）</p>`:""}`;
  }
  function transactionLabel(row){const categories=mapById(ui.categories),accounts=mapById(ui.accounts),cards=mapById(ui.cards);if(row.type==="transfer")return {title:"帳戶轉帳",sub:`${accounts.get(row.fromAccountId)?.name||"歷史帳戶"} → ${accounts.get(row.toAccountId)?.name||"歷史帳戶"}`,account:""};if(row.type==="credit_card_purchase")return {title:categories.get(row.categoryId)?.name||"歷史分類",sub:row.note||"信用卡消費",account:cards.get(row.creditCardId)?.name||"歷史信用卡"};if(row.type==="credit_card_payment")return {title:"信用卡繳款",sub:row.note||cards.get(row.creditCardId)?.name||"歷史信用卡",account:accounts.get(row.fromAccountId||row.accountId)?.name||"歷史帳戶"};return {title:categories.get(row.categoryId)?.name||"歷史分類",sub:row.note||transactionTypes[row.type]||row.type,account:accounts.get(row.accountId)?.name||"歷史帳戶"};}
  function signedAmount(row){return row.type==="income"?`+${money(row.amount)}`:row.type==="transfer"?money(row.amount):`−${money(row.amount)}`;}
  function transactionRows(rows,compact=false){return `<div class="finance-transaction-list">${rows.map(row=>{const label=transactionLabel(row);return `<article class="finance-transaction-row"><span class="finance-transaction-icon ${row.type}" aria-hidden="true">${transactionIcons[row.type]||"•"}</span><time datetime="${esc(row.date)}">${esc(row.date.slice(5).replace('-','/'))}</time><div class="finance-transaction-main"><small>${esc(transactionTypes[row.type]||row.type)}</small><b>${esc(label.sub||label.title)}</b><span>${esc(label.title)}</span></div><span class="finance-account-name">${esc(label.account||"—")}</span><strong class="${row.type}">${signedAmount(row)}</strong>${compact?"":`<div class="finance-row-actions"><button class="finance-link" data-finance-action="edit-transaction" data-id="${esc(row.id)}">編輯</button><button class="finance-link danger" data-finance-action="delete-transaction" data-id="${esc(row.id)}">刪除</button></div>`}</article>`;}).join("")}</div>`;}
  function accountCards(compact=false){const rows=compact?activeAccounts():ui.accounts.filter(a=>!a.deletedAt);return `<div class="finance-account-grid">${rows.map(row=>`<article class="finance-account-card ${row.archived?"archived":""}"><div><small>${esc(accountTypes[row.type]||row.type)}${row.archived?" · 已封存":""}</small><h3>${esc(row.name)}</h3>${row.bankName||row.last4?`<p>${esc(row.bankName||"")}${row.last4?` · •••• ${esc(row.last4)}`:""}</p>`:""}</div><strong>${money(balance(row),row.currency||"TWD")}</strong>${compact?"":`<div class="finance-card-actions"><button class="finance-link" data-finance-action="edit-account" data-id="${esc(row.id)}">編輯</button>${row.archived?"":`<button class="finance-link danger" data-finance-action="archive-account" data-id="${esc(row.id)}">封存</button>`}</div>`}</article>`).join("")}</div>`;}
  function cardCards(){return `<div class="finance-account-grid">${ui.cards.map(row=>{const cycle=FinanceDomain.calculateCreditCardCycle(row,ui.transactions,FinanceUiModel.localDate());return `<article class="finance-account-card ${row.archived?"archived":""}"><div><small>${esc(row.bankName||"發卡機構未填")}${row.archived?" · 已封存":""}</small><h3>${esc(row.name)}</h3><p>${row.last4?`•••• ${esc(row.last4)} · `:""}結帳 ${row.closingDay} 日／繳款 ${row.dueDay} 日</p><p>付款帳戶：${esc(byId(ui.accounts,row.linkedPaymentAccountId)?.name||"未設定")}</p></div><div class="finance-card-value"><small>本期刷卡</small><strong>${money(cycle.purchases)}</strong><small>本期已繳卡費</small><strong>${money(cycle.payments)}</strong><small>目前未繳總額</small><strong>${money(cycle.outstanding)}</strong>${cycle.available?`<small>未出帳 ${money(cycle.unbilled)}／已出帳未繳 ${money(cycle.billedUnpaid)}</small>`:`<small>未設定有效結帳日，不顯示帳單細分</small>`}</div><div class="finance-card-actions"><button class="finance-link" data-finance-action="edit-card" data-id="${esc(row.id)}">編輯</button>${row.archived?"":`<button class="finance-link danger" data-finance-action="archive-card" data-id="${esc(row.id)}">封存</button>`}</div></article>`;}).join("")}</div>`;}
  function quickActions(){return `<section class="finance-section finance-quick"><div class="finance-section-head"><div><small>QUICK ACTIONS</small><h2>快速記帳</h2></div></div><div class="finance-quick-grid">${[["income","↗","收入"],["expense","↘","支出"],["transfer","⇄","轉帳"],["credit_card_purchase","◇","信用卡消費"],["credit_card_payment","✓","信用卡繳款"]].map(([type,icon,label])=>`<button data-finance-action="quick-transaction" data-type="${type}" ${type.includes('credit_card')&&!activeCards().length?'disabled':''}><i class="${type}">${icon}</i><span>${label}</span></button>`).join("")}<button data-finance-action="focus-ai-input"><i class="ai">✦</i><span>文字 AI</span></button></div></section>`;}
  function aiStatusLabel(){if(ui.ai.status==="checking")return productionJobBridge?"檢查家中 AI 主機中":"檢查安全閘道中";if(ui.ai.status==="connected")return productionJobBridge?(ui.host.availability?.state==="busy"?"家中 AI 主機處理中":"家中 AI 主機在線"):"Finance AI Gateway 已連線";if(ui.ai.status==="stale")return"家中 AI 主機可能暫時休眠";if(ui.ai.status==="disconnected")return productionJobBridge?"家中 AI 主機離線":"安全閘道暫時不可用";return"尚未檢查";}
  function memoryResult(){const applied=ui.ai.phase3?.ruleResult?.memory?.applied||[];if(!applied.length)return"";return `<div class="finance-memory-chip"><strong>已套用確認規則</strong><span>${applied.map(item=>`${esc(item.field)}：${esc(item.value)}`).join(" · ")}</span><button type="button" data-finance-action="view-rule-memory">查看規則</button></div>`;}
  function aiResult(){const result=ui.ai.result,validation=ui.ai.validation;if(!result)return"";const committed=ui.ai.committed,status=committed?"已安全記帳":validation?.status==="ready"?(validation.commitEligible?"可以安全入帳":"需人工確認"):validation?.status==="blocked"?"已阻擋":"需要補充資料",canApply=result.valid&&validation?.status!=="blocked"&&!committed,canConfirm=validation?.status==="ready"&&validation.commitEligible&&!committed;return `<div class="finance-ai-result"><header><div><span>VALIDATED DRAFT</span><strong>${status}</strong></div><small>${committed?`正式交易 ${esc(committed.id||"")} 已建立`:ui.ai.dryRun?"安全檢查已通過，等待你的確認":"尚未寫入帳本"}</small></header>${memoryResult()}<dl><dt>類型</dt><dd>${esc(transactionTypes[result.draft.type]||result.draft.type||"未判定")}</dd><dt>金額</dt><dd>${result.draft.amount==null?"未判定":money(result.draft.amount)}</dd><dt>日期</dt><dd>${esc(result.draft.date||"未判定")}</dd><dt>分類</dt><dd>${esc(result.draft.category||"未判定")}</dd><dt>付款來源</dt><dd>${esc(result.draft.account||result.draft.creditCard||result.draft.fromAccount||"未判定")}</dd></dl>${draftResultList("需要補充",result.unresolved,"unresolved")}${draftResultList("名稱不明確",result.ambiguous,"ambiguous")}${draftResultList("安全驗證阻擋",validation?.invalidFields,"errors")}${draftResultList("安全驗證問題",validation?.issues,"unresolved")}${draftResultList("安全驗證警告",validation?.warnings,"warnings")}${draftResultList("Draft 驗證錯誤",result.errors,"errors")}${canApply||canConfirm?`<div class="finance-ai-result-actions">${canApply?`<button class="finance-button" data-finance-action="apply-ollama-draft">套用到記帳表單</button>`:""}${canConfirm?`<button class="finance-button primary" data-finance-action="confirm-ai-transaction" ${ui.ai.loading?"disabled":""}>確認記帳</button>`:""}</div>`:""}</div>`;}
  function advancedQueryResult(){
    const row=ui.advanced.query;if(!row)return"";if(!row.ok)return `<section class="finance-ledger-query" role="status"><small>唯讀帳本查詢</small><strong>需要你指定更明確的帳戶、信用卡或分類。</strong></section>`;
    const result=row.result||{},type=row.query.type;let answer="";
    if(type==="RECENT_TRANSACTIONS")answer=`最近 ${result.transactions.length} 筆交易`;
    else answer=`${result.entity?.name?`${result.entity.name}：`:""}${money(result.amount||0)}${result.count!=null?`（${result.count} 筆）`:""}`;
    return `<section class="finance-ledger-query" role="status"><small>唯讀帳本查詢 · 不會建立交易</small><strong>${esc(answer)}</strong>${row.warning?`<p>${esc(row.warning)}</p>`:""}${type==="RECENT_TRANSACTIONS"&&result.transactions.length?transactionRows(result.transactions,true):""}</section>`;
  }
  function candidatePaymentOptions(candidate){const value=candidate.draft.fromAccount||candidate.draft.account||candidate.draft.creditCard||"";return `<option value="">未指定</option><optgroup label="帳戶">${activeAccounts().map(row=>`<option value="account|${esc(row.name)}" ${value===row.name?"selected":""}>${esc(row.name)}</option>`).join("")}</optgroup><optgroup label="信用卡">${activeCards().map(row=>`<option value="creditCard|${esc(row.name)}" ${value===row.name?"selected":""}>${esc(row.name)}</option>`).join("")}</optgroup>`;}
  function advancedReviewBasket(){
    const candidates=advancedSession.list();if(!candidates.length)return"";const ready=candidates.filter(row=>row.status==="READY"&&row.validation?.commitEligible).length;
    return `<section class="finance-review-basket"><header><div><small>PHASE 10 · REVIEW BASKET</small><h3>逐筆確認候選交易</h3></div><div><button class="finance-button" data-finance-action="clear-advanced-session">清除暫存</button><button class="finance-button primary" data-finance-action="confirm-all-ready" ${ready&&!ui.advanced.busy?"":"disabled"}>確認全部 READY（${ready}）</button></div></header>${ui.advanced.message?`<p class="finance-advanced-message" role="status">${esc(ui.advanced.message)}</p>`:""}<div class="finance-review-list">${candidates.map((candidate,index)=>{const draft=candidate.draft||{},validation=candidate.validation||{},canConfirm=candidate.status==="READY"&&validation.commitEligible;return `<article class="finance-review-item ${candidate.status.toLowerCase()}" data-draft-id="${esc(candidate.draftId)}"><header><span>第 ${index+1} 筆</span><strong>${esc(candidate.status)}</strong></header><blockquote>${esc(candidate.rawText)}</blockquote><dl><dt>類型</dt><dd>${esc(transactionTypes[draft.type]||draft.type||"未判定")}</dd><dt>金額</dt><dd>${draft.amount==null?"未判定":money(draft.amount)}</dd><dt>日期</dt><dd>${esc(draft.date||"未判定")}</dd><dt>分類</dt><dd>${esc(draft.category||"未判定")}</dd><dt>付款來源</dt><dd>${esc(draft.account||draft.creditCard||draft.fromAccount||"未判定")}</dd></dl>${draftResultList("安全驗證阻擋",validation.invalidFields,"errors")}${draftResultList("需要補充",validation.issues,"unresolved")}<form data-finance-form="advanced-edit"><input type="hidden" name="draftId" value="${esc(candidate.draftId)}"><label>金額<input name="amount" inputmode="numeric" value="${esc(draft.amount??"")}" ${["COMMITTED","CANCELLED"].includes(candidate.status)?"disabled":""}></label><label>日期<input name="date" type="date" value="${esc(draft.date||"")}" ${["COMMITTED","CANCELLED"].includes(candidate.status)?"disabled":""}></label><label>付款來源<select name="payment" ${["COMMITTED","CANCELLED"].includes(candidate.status)?"disabled":""}>${candidatePaymentOptions(candidate)}</select></label><button class="finance-button" ${["COMMITTED","CANCELLED"].includes(candidate.status)?"disabled":""}>更新</button></form><footer><button class="finance-button danger" data-finance-action="cancel-advanced-draft" data-id="${esc(candidate.draftId)}" ${["COMMITTED","CANCELLED"].includes(candidate.status)?"disabled":""}>取消此筆</button><button class="finance-button primary" data-finance-action="confirm-advanced-draft" data-id="${esc(candidate.draftId)}" ${canConfirm&&!ui.advanced.busy?"":"disabled"}>確認記帳</button></footer></article>`;}).join("")}</div></section>`;
  }
  function aiQuickCard(){
    const bridge=productionJobBridge,unsupported="此瀏覽器不支援語音辨識，仍可使用文字輸入。";
    return `<section class="finance-section finance-ai-quick" data-finance-voice-root><div class="finance-section-head"><div><small>${bridge?"SUPABASE JOB BRIDGE · HOME AI":"LOCAL AI · SECURE GATEWAY"}</small><h2>AI 快速記帳</h2></div><span class="finance-ai-status ${ui.ai.status}" data-finance-host-status><i></i><span data-finance-host-status-text>${esc(aiStatusLabel())}</span></span></div><div class="finance-advanced-toggle"><div><strong>進階對話模式</strong><small>可一次整理多筆、修改、取消及唯讀查詢</small></div><button type="button" class="finance-button ${ui.advanced.enabled?"primary":""}" data-finance-action="toggle-advanced-mode" aria-pressed="${ui.advanced.enabled}">${ui.advanced.enabled?"已開啟":"開啟"}</button></div><p>${bridge?"輸入只會以短生命週期 AI Job 送往 Supabase，由家中已登入的 AI Host 取件並呼叫 localhost Gateway；結果回到此裝置後仍會經過安全驗證。":"輸入一段記帳文字。內容只會送到本機 Finance AI Gateway；完整且通過安全驗證的 Draft 才會進入既有記帳流程。"}</p><form data-finance-form="ai-quick"><div class="finance-ai-input"><label for="finance-ai-text">自然語言記帳</label><div class="finance-ai-input-row"><textarea id="finance-ai-text" name="aiText" rows="3" maxlength="300" placeholder="例如：早餐80現金，午餐120現金" ${ui.ai.loading||ui.advanced.busy?"disabled":""}>${esc(ui.ai.input)}</textarea><button type="button" class="finance-voice-button ${voiceActive()?"listening":""}" data-finance-action="toggle-voice" aria-pressed="${voiceActive()}" ${!ui.voice.supported||ui.ai.loading||ui.advanced.busy||ui.voice.status==="processing"?"disabled":""}>${voiceButtonLabel()}</button></div></div><p class="finance-voice-privacy">語音由瀏覽器辨識；本網站只接收辨識後文字，不保存音檔。語音說「全部確認」也不會自動入帳。</p><p class="finance-voice-unsupported" data-finance-voice-unsupported ${ui.voice.supported?"hidden":""}>${unsupported}</p><p class="finance-voice-interim" data-finance-voice-interim aria-live="polite" ${ui.voice.interim?"":"hidden"}>${ui.voice.interim?`${esc(`聽到：${ui.voice.interim}`)}`:""}</p><p class="finance-voice-error" data-finance-voice-error role="alert" ${ui.voice.error?"":"hidden"}>${esc(ui.voice.error)}</p><div class="finance-ai-meta"><span>傳輸：${bridge?"Supabase 工作佇列 → 家中 AI":"本機安全閘道"}${ui.ai.jobStatus?` · ${esc(ui.ai.jobStatus)}`:""}</span><div>${ui.ai.loading||ui.advanced.busy?`<button type="button" class="finance-button" data-finance-action="cancel-ai">取消等待</button><span class="finance-ai-loading"><i></i>正在整理並安全驗證交易……</span>`:`<button class="finance-button primary" data-finance-ai-submit ${voiceActive()?"disabled":""}>${ui.advanced.enabled?"整理指令":"AI 解析"}</button>`}</div></div></form>${ui.ai.error?`<div class="finance-ai-error" role="alert">${esc(ui.ai.error)}</div>`:""}${ui.advanced.enabled?`${advancedQueryResult()}${advancedReviewBasket()}`:aiResult()}</section>`;
  }
  function aiHostCard(){if(!aiHostMode)return"";const state=ui.host.state||{},status=state.busy?"處理中":state.paused?"已暫停":state.active?"在線":"離線",recent=state.lastCompleted;return `<section class="finance-section finance-ai-host-card"><div class="finance-section-head"><div><small>BROWSER AI HOST · PHASE 6B</small><h2>家中 AI 主機</h2></div><span class="finance-ai-status ${state.active?"connected":"disconnected"}"><i></i>${esc(status)}</span></div><div class="finance-host-grid"><div><small>Host ID</small><strong>${esc(state.hostId||"初始化中")}</strong></div><div><small>目前工作</small><strong>${esc(state.currentJob?.request_id||"待命")}</strong></div><div><small>最近結果</small><strong>${esc(recent?`${recent.status} · ${recent.requestId||recent.id}`:"尚無")}</strong></div></div>${ui.host.error?`<div class="finance-ai-error" role="alert">${esc(ui.host.error)}</div>`:""}<div class="finance-actions"><button class="finance-button" data-finance-action="host-health">立即健康檢查</button><button class="finance-button primary" data-finance-action="${state.paused?"host-resume":"host-pause"}" ${state.active?"":"disabled"}>${state.paused?"恢復取件":"暫停取件"}</button></div><p>此分頁只從 Supabase 取得你自己的短期 AI Job，並只呼叫 <code>127.0.0.1:4181</code>。請保持分頁開啟。</p></section>`;}
  function trendCard(){const months=FinanceUiModel.recentMonths(6),trend=FinanceDomain.summarizeMonthlyTrend(ui.transactions,months),max=Math.max(1,...trend.flatMap(row=>[row.income,row.expense]));return `<section class="finance-section finance-chart-card"><div class="finance-section-head"><div><small>6 MONTHS</small><h2>收支趨勢</h2></div><button class="finance-link" data-finance-view="reports">完整報表 →</button></div><div class="finance-dashboard-trend">${trend.map(row=>`<div><span>${esc(row.month.slice(5))}月</span><div><i class="income" style="height:${Math.max(3,row.income/max*100)}%"></i><i class="expense" style="height:${Math.max(3,row.expense/max*100)}%"></i></div><small>${money(row.income)}<br>${money(row.expense)}</small></div>`).join("")}</div><div class="finance-chart-legend"><span><i class="income"></i>收入</span><span><i class="expense"></i>支出</span></div></section>`;}
  function categoryCard(){const range=FinanceUiModel.monthRange(0),rows=FinanceDomain.summarizeExpensesByCategory(ui.transactions,range.start,range.end),categories=mapById(ui.categories),total=rows.reduce((sum,row)=>sum+row.amount,0),colors=['#44d6a1','#64a8ff','#ffad5c','#df79d6','#f16f73','#a2a8bd'];return `<section class="finance-section finance-category-card"><div class="finance-section-head"><div><small>THIS MONTH</small><h2>支出分類</h2></div><button class="finance-link" data-finance-view="reports">查看分析 →</button></div>${rows.length?`<div class="finance-donut-wrap"><div class="finance-donut" style="background:conic-gradient(${rows.slice(0,6).map((row,index)=>{const before=rows.slice(0,index).reduce((sum,item)=>sum+item.amount,0)/total*100,after=(before+row.amount/total*100);return `${colors[index%colors.length]} ${before}% ${after}%`;}).join(',')})"><strong>${money(total)}<small>本月支出</small></strong></div><div class="finance-category-legend">${rows.slice(0,6).map((row,index)=>`<div><i style="background:${colors[index]}"></i><span>${esc(categories.get(row.categoryId)?.name||'歷史分類')}<small>${Math.round(row.amount/total*100)}%</small></span><strong>${money(row.amount)}</strong></div>`).join('')}</div></div>`:empty("本月尚無支出","開始記帳後顯示分類分析。")}</section>`;}
  function overview(){const recent=FinanceUiModel.sortTransactions(ui.transactions).slice(0,6);return `<div class="finance-dashboard">${aiHostCard()}<div data-finance-overview-stats>${stats(true)}</div>${quickActions()}${aiQuickCard()}<div class="finance-dashboard-main">${trendCard()}${categoryCard()}</div><div class="finance-dashboard-lower"><section class="finance-section finance-recent"><div class="finance-section-head"><div><small>LATEST ACTIVITY</small><h2>最近交易</h2></div><button class="finance-link" data-finance-view="transactions">查看全部 →</button></div>${recent.length?transactionRows(recent,true):empty("目前沒有交易","新增收入、支出或轉帳。")}</section><aside class="finance-dashboard-side"><section class="finance-section"><div class="finance-section-head"><h2>帳戶餘額</h2><button class="finance-link" data-finance-view="accounts">管理 →</button></div>${activeAccounts().length?`<div class="finance-balance-list">${activeAccounts().slice(0,5).map(row=>`<button data-finance-view="accounts"><i>${esc((accountTypes[row.type]||'帳').slice(0,1))}</i><span>${esc(row.name)}<small>${esc(accountTypes[row.type]||row.type)}</small></span><strong>${money(balance(row),row.currency||"TWD")}</strong></button>`).join('')}</div>`:empty("還沒有帳戶","先建立帳戶。")}</section><section class="finance-section"><div class="finance-section-head"><h2>信用卡</h2><button class="finance-link" data-finance-view="cards">管理 →</button></div>${activeCards().length?`<div class="finance-card-mini-list">${activeCards().slice(0,4).map(card=>`<button data-finance-view="cards"><span>${esc(card.name)}<small>${esc(card.bankName||'信用卡')} ${card.last4?`•••• ${esc(card.last4)}`:''}</small></span><strong><small>目前未繳</small>${money(outstanding(card))}</strong></button>`).join('')}</div>`:empty("還沒有信用卡","新增後顯示目前未繳。")}</section></aside></div></div>`;}
  function accountForm(){const row=ui.edit?.id?byId(ui.accounts,ui.edit.id):null;return `<form class="finance-form-card" data-finance-form="account" novalidate><div class="finance-form-head"><div><span>${row?"編輯帳戶":"新增帳戶"}</span><h2>${esc(row?.name||"建立帳戶")}</h2></div><button type="button" class="finance-link" data-finance-action="cancel-edit">取消</button></div><div class="finance-form-grid">${field("name","帳戶名稱",`<input name="name" required maxlength="60" value="${esc(row?.name||"")}">`)}${field("type","帳戶類型",`<select name="type">${Object.entries(accountTypes).map(([value,label])=>`<option value="${value}" ${row?.type===value?"selected":""}>${label}</option>`).join("")}</select>`)}${field("bankName","金融機構（選填）",`<input name="bankName" maxlength="60" value="${esc(row?.bankName||"")}">`,false)}${field("last4","帳號末四碼（選填）",`<input name="last4" inputmode="numeric" maxlength="4" value="${esc(row?.last4||"")}">`)}${field("initialBalance",`初始餘額（${esc(setting("baseCurrency","TWD"))}）`,`<input name="initialBalance" ${row?"readonly":""} inputmode="numeric" required value="${esc(row?.initialBalance??"")}">`)}<label class="finance-checkbox"><input type="checkbox" name="includeInAssets" ${row?.includeInAssets===false?"":"checked"}> 納入總資產</label><p class="finance-help">股票市值會另計。投資帳戶餘額只填現金；若餘額已含股票市值，請取消勾選以免重複計算。</p></div><footer><button type="button" class="finance-button" data-finance-action="cancel-edit">取消</button><button class="finance-button primary">儲存帳戶</button></footer></form>`;}
  function accountsPage(){return `${pageHead("帳戶","我的帳戶",`<button class="finance-button primary" data-finance-action="new-account">＋ 新增帳戶</button>`)}${ui.edit?.kind==="account"?accountForm():ui.accounts.length?accountCards():empty("還沒有帳戶","先建立第一個帳戶。")}`;}
  function cardForm(){const row=ui.edit?.id?byId(ui.cards,ui.edit.id):null;return `<form class="finance-form-card" data-finance-form="card" novalidate><div class="finance-form-head"><div><span>${row?"編輯信用卡":"新增信用卡"}</span><h2>${esc(row?.name||"建立信用卡")}</h2></div><button type="button" class="finance-link" data-finance-action="cancel-edit">取消</button></div><div class="finance-form-grid">${field("name","卡片名稱",`<input name="name" required maxlength="60" value="${esc(row?.name||"")}">`)}${field("bankName","銀行／發卡機構",`<input name="bankName" maxlength="60" value="${esc(row?.bankName||"")}">`,false)}${field("last4","卡號末四碼",`<input name="last4" inputmode="numeric" maxlength="4" value="${esc(row?.last4||"")}">`)}${field("creditLimit","信用額度（只供參考）",`<input name="creditLimit" inputmode="numeric" value="${esc(row?.creditLimit??0)}">`)}${field("closingDay","結帳日",`<input name="closingDay" type="number" min="1" max="31" value="${esc(row?.closingDay??1)}">`)}${field("dueDay","繳款日",`<input name="dueDay" type="number" min="1" max="31" value="${esc(row?.dueDay??15)}">`)}${field("linkedPaymentAccountId","預設付款帳戶",`<select name="linkedPaymentAccountId">${options(activeAccounts(),row?.linkedPaymentAccountId,"name","不指定")}</select>`)}</div><footer><button type="button" class="finance-button" data-finance-action="cancel-edit">取消</button><button class="finance-button primary">儲存信用卡</button></footer></form>`;}
  function cardsPage(){return `${pageHead("信用卡","信用卡與目前未繳",`<div class="finance-actions"><button class="finance-button" data-finance-action="new-card-payment" ${activeCards().length&&activeAccounts().length?"":"disabled"}>繳卡費</button><button class="finance-button" data-finance-action="new-card-purchase" ${activeCards().length?"":"disabled"}>記刷卡</button><button class="finance-button primary" data-finance-action="new-card">＋ 新增信用卡</button></div>`)}<p class="finance-help">「目前未繳」依本機 Ledger 的信用卡消費減繳款計算，不代表銀行正式帳單金額。</p>${ui.edit?.kind==="card"?cardForm():ui.cards.length?cardCards():empty("還沒有信用卡","新增信用卡後可記錄消費與繳款。")}`;}
  function categoryForm(){const row=ui.edit?.id?byId(ui.categories,ui.edit.id):null;return `<form class="finance-form-card" data-finance-form="category" novalidate><div class="finance-form-head"><div><span>${row?"編輯分類":"新增分類"}</span><h2>${esc(row?.name||"建立分類")}</h2></div><button type="button" class="finance-link" data-finance-action="cancel-edit">取消</button></div><div class="finance-form-grid">${field("name","分類名稱",`<input name="name" maxlength="40" value="${esc(row?.name||"")}">`)}${field("type","分類類型",`<select name="type" ${row?.system?"disabled":""}><option value="expense" ${row?.type!=="income"?"selected":""}>支出</option><option value="income" ${row?.type==="income"?"selected":""}>收入</option></select>${row?.system?`<input type="hidden" name="type" value="${esc(row.type)}">`:""}`)}${field("icon","短圖示（選填）",`<input name="icon" maxlength="2" value="${esc(row?.icon||"")}">`,false)}</div><footer><button type="button" class="finance-button" data-finance-action="cancel-edit">取消</button><button class="finance-button primary">儲存分類</button></footer></form>`;}
  function categoryGroup(type,title){const rows=ui.categories.filter(row=>row.type===type);return `<section class="finance-section"><h2>${title}</h2><div class="finance-category-grid">${rows.map(row=>`<article class="finance-category-item ${row.archived?"archived":""}"><span>${esc(row.icon||"類")}</span><div><b>${esc(row.name)}</b><small>${row.system?"系統分類":"自訂分類"}${row.archived?" · 已封存":""}</small></div><button class="finance-link" data-finance-action="edit-category" data-id="${esc(row.id)}">編輯</button>${row.archived?"":`<button class="finance-link danger" data-finance-action="archive-category" data-id="${esc(row.id)}">封存</button>`}</article>`).join("")}</div></section>`;}
  function categoriesPage(){return `${pageHead("分類","收入與支出分類",`<button class="finance-button primary" data-finance-action="new-category">＋ 新增分類</button>`)}${ui.edit?.kind==="category"?categoryForm():`${categoryGroup("expense","支出分類")}${categoryGroup("income","收入分類")}`}`;}
  function transactionFilters(){return `<form class="finance-filter" data-finance-form="filter"><select name="period" aria-label="日期篩選"><option value="month" ${ui.filters.period==="month"?"selected":""}>本月</option><option value="previous" ${ui.filters.period==="previous"?"selected":""}>上月</option><option value="custom" ${ui.filters.period==="custom"?"selected":""}>自訂日期</option></select><input type="date" name="start" aria-label="開始日期" value="${esc(ui.filters.start)}" ${ui.filters.period!=="custom"?"hidden":""}><input type="date" name="end" aria-label="結束日期" value="${esc(ui.filters.end)}" ${ui.filters.period!=="custom"?"hidden":""}><select name="type" aria-label="類型篩選"><option value="">全部類型</option>${Object.entries(transactionTypes).map(([value,label])=>`<option value="${value}" ${ui.filters.type===value?"selected":""}>${label}</option>`).join("")}</select><input type="search" name="query" value="${esc(ui.filters.query)}" placeholder="搜尋備註、分類、帳戶" aria-label="搜尋交易"><button class="finance-button">套用</button></form>`;}
  function aiDraftBanner(){if(!ui.aiDraftApplied)return"";return `<section class="finance-ai-draft-banner" role="status"><div><span>✦ DRAFT 建議</span><strong>尚未寫入帳本，請確認後再記帳。</strong><small>來源：${esc(ui.aiDraftApplied.source||"unknown")} · 你可以直接修改下方欄位。</small></div><div><button type="button" class="finance-button" data-finance-action="focus-draft-form">修改</button><button type="button" class="finance-button" data-finance-action="clear-ai-draft">清除 Draft</button></div></section>`;}
  function transactionForm(){const existing=ui.edit?.id?byId(ui.transactions,ui.edit.id):null,row=ui.draft||existing||{type:"expense",date:FinanceUiModel.localDate(),amount:"",note:""},type=row.type||"expense",withHistorical=(activeRows,allRows,id)=>id&&!activeRows.some(item=>item.id===id)&&byId(allRows,id)?[byId(allRows,id),...activeRows]:activeRows,accounts=withHistorical(activeAccounts(),ui.accounts,row.accountId||row.fromAccountId||row.toAccountId),cards=withHistorical(activeCards(),ui.cards,row.creditCardId),categories=withHistorical(activeCategories(type==="income"?"income":"expense"),ui.categories,row.categoryId);let refs="";if(["income","expense"].includes(type))refs=`${field("categoryId","分類",`<select name="categoryId">${options(categories,row.categoryId,item=>`${item.name}${item.archived?"（已封存）":""}`)}</select>`)}${field("accountId",type==="income"?"入帳帳戶":"付款帳戶",`<select name="accountId">${options(accounts,row.accountId,item=>`${item.name}${item.archived?"（已封存）":""}`)}</select>`)}`;if(type==="transfer"){const fromAccounts=withHistorical(activeAccounts(),ui.accounts,row.fromAccountId),toAccounts=withHistorical(activeAccounts(),ui.accounts,row.toAccountId);refs=`${field("fromAccountId","轉出帳戶",`<select name="fromAccountId">${options(fromAccounts,row.fromAccountId,item=>`${item.name}${item.archived?"（已封存）":""}`)}</select>`)}${field("toAccountId","轉入帳戶",`<select name="toAccountId">${options(toAccounts,row.toAccountId,item=>`${item.name}${item.archived?"（已封存）":""}`)}</select>`)}`;}if(type==="credit_card_purchase")refs=`${field("creditCardId","信用卡",`<select name="creditCardId">${options(cards,row.creditCardId,item=>`${item.name}${item.archived?"（已封存）":""}`)}</select>`)}${field("categoryId","支出分類",`<select name="categoryId">${options(categories,row.categoryId,item=>`${item.name}${item.archived?"（已封存）":""}`)}</select>`)}`;if(type==="income"){
      const purchases=ui.transactions.filter(x=>!x.deletedAt&&
        ["expense","credit_card_purchase"].includes(x.type))
        .slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,100);
      const existingLink=String(row.refundOfTransactionId||"");
      const candidate=purchases.some(x=>x.id===existingLink)?purchases:
        [...(ui.transactions.filter(x=>x.id===existingLink)),...purchases];
      refs+=field("refundOfTransactionId","退款對應的原始消費（選填）",
        '<select name="refundOfTransactionId"><option value="">一般收入（不扣抵預算）</option>'+
        candidate.map(x=>'<option value="'+esc(x.id)+'"'+(x.id===existingLink?' selected':'')+'>'+
          esc(x.date+" · "+x.amount+" 元 · "+x.id.slice(0,16))+'</option>').join("")+'</select>');
      refs+='<p class="finance-help finance-wide">只有選定真實原始消費並確認儲存的收入，才會沖回該筆消費的原月份預算；一般收入不視為退款。</p>';
    }
    if(type==="credit_card_payment")refs=`${field("fromAccountId","付款帳戶",`<select name="fromAccountId">${options(accounts,row.fromAccountId||row.accountId,item=>`${item.name}${item.archived?"（已封存）":""}`)}</select>`)}${field("creditCardId","信用卡",`<select name="creditCardId">${options(cards,row.creditCardId,item=>`${item.name}${item.archived?"（已封存）":""}`)}</select>`)}`;return `${aiDraftBanner()}<form class="finance-form-card" data-finance-form="transaction" novalidate><div class="finance-form-head"><div><span>${existing?"修改交易":"新增交易"}</span><h2>${transactionTypes[type]||"記帳"}</h2></div><button type="button" class="finance-link" data-finance-action="cancel-edit">取消</button></div><div class="finance-type-switch five" role="group" aria-label="交易類型">${Object.entries(transactionTypes).map(([value,label])=>`<label><input type="radio" name="type" value="${value}" ${type===value?"checked":""}>${label}</label>`).join("")}</div><div class="finance-form-grid">${field("date","日期",`<input type="date" name="date" value="${esc(row.date||FinanceUiModel.localDate())}">`)}${field("amount",`金額（${esc(setting("baseCurrency","TWD"))}）`,`<input name="amount" inputmode="numeric" value="${esc(row.amount??"")}">`)}${refs}${type==="credit_card_payment"?`<p class="finance-help finance-wide">信用卡繳款只會扣除付款帳戶並降低卡片未繳，不會再次列入支出或支出分類。</p>`:""}<label class="finance-wide">備註（選填）<textarea name="note" maxlength="200" rows="3">${esc(row.note||"")}</textarea></label></div><footer><button type="button" class="finance-button" data-finance-action="cancel-edit">取消</button><button class="finance-button primary">預覽確認</button></footer></form>`;}
  function draftResultList(title,rows,kind){if(!rows?.length)return"";return `<section class="${kind}"><h4>${title}</h4><ul>${rows.map(row=>`<li><b>${esc(row.field||row.code||"")}</b> ${esc(row.value??"")}<span>${esc(row.message||"")}</span></li>`).join("")}</ul></section>`;}
  function draftTestPanel(){if(!draftTestEnabled)return"";const result=ui.draftTestResult,validation=ui.draftTestValidation,dryRun=ui.draftTestDryRun,canApply=result?.valid&&validation?.status!=="blocked";return `<details class="finance-draft-test" open><summary><span>✦ Finance Phase 4 Dry Run</span><small>安全驗證 · 不會寫入帳本</small></summary><form data-finance-form="draft-test" novalidate><label>貼入 JSON Draft<textarea name="draftJson" rows="12" spellcheck="false">${esc(ui.draftTestInput)}</textarea></label><div class="finance-actions"><button class="finance-button primary">驗證 Draft</button>${canApply?`<button type="button" class="finance-button" data-finance-action="apply-ai-draft">套用到記帳表單</button>`:""}</div></form>${ui.draftTestError?`<div class="finance-draft-test-error" role="alert">${esc(ui.draftTestError)}</div>`:""}${result?`<div class="finance-draft-result"><header><strong>${validation?.status==="ready"?"READY":validation?.status==="blocked"?"BLOCKED":"NEEDS INPUT"}</strong><span>${dryRun?"Payload 已建立，交易筆數不變":validation?.status==="ready"?"含警告，保留人工確認":"請處理缺漏或阻擋原因"}</span></header><section><h4>Normalized Draft</h4><pre>${esc(JSON.stringify(result.draft,null,2))}</pre></section><section><h4>Resolved References</h4><pre>${esc(JSON.stringify(validation?.resolved||{},null,2))}</pre></section>${dryRun?`<section><h4>Dry-run Commit Payload</h4><pre>${esc(JSON.stringify(dryRun.payload,null,2))}</pre></section>`:""}${draftResultList("Missing",(validation?.missingFields||[]).map(field=>({field,message:"需要補充"})),"unresolved")}${draftResultList("Invalid",validation?.invalidFields,"errors")}${draftResultList("Issues",validation?.issues,"unresolved")}${draftResultList("Warnings",validation?.warnings,"warnings")}${draftResultList("Adapter Errors",result.errors,"errors")}</div>`:""}</details>`;}
  function transactionsPage(){const lookups={accounts:mapById(ui.accounts),cards:mapById(ui.cards),categories:mapById(ui.categories)},rows=FinanceUiModel.filterTransactions(ui.transactions,ui.filters,lookups);return `${pageHead("記帳","交易紀錄",`<button class="finance-button primary" data-finance-action="new-transaction" ${activeAccounts().length?"":"disabled"}>＋ 新增記帳</button>`)}${draftTestPanel()}${ui.edit?.kind==="transaction"?transactionForm():`${transactionFilters()}${rows.length?transactionRows(rows):empty("沒有符合條件的交易","調整日期、類型或搜尋條件。")}`}`;}
  function reportsPage(){const range=FinanceUiModel.monthRange(0),cardPayments=FinanceDomain.calculateMonthlyCreditCardPayments(ui.transactions,month()),categories=mapById(ui.categories),categoryRows=FinanceDomain.summarizeExpensesByCategory(ui.transactions,range.start,range.end),months=FinanceUiModel.recentMonths(6),trend=FinanceDomain.summarizeMonthlyTrend(ui.transactions,months),max=Math.max(1,...trend.flatMap(row=>[row.income,row.expense]));return `${pageHead("報表","基本財務報表")}${stats()}<section class="finance-section"><h2>本月卡費繳款</h2><p class="finance-help">${money(cardPayments)}｜屬付款帳戶現金流，不併入本月消費支出與分類支出。</p></section><div class="finance-report-grid"><section class="finance-section"><h2>本月各分類支出</h2>${categoryRows.length?`<div class="finance-bars">${categoryRows.map(row=>`<div><span>${esc(categories.get(row.categoryId)?.name||"歷史分類")}</span><i style="--value:${Math.max(2,row.amount/Math.max(1,categoryRows[0].amount)*100)}%"></i><strong>${money(row.amount)}</strong></div>`).join("")}</div>`:empty("本月尚無支出","新增支出後顯示分類統計。")}</section><section class="finance-section"><h2>各帳戶餘額</h2><div class="finance-summary-list">${ui.accounts.map(row=>`<div><span>${esc(row.name)}${row.archived?"（已封存）":""}</span><strong>${money(balance(row),row.currency||"TWD")}</strong></div>`).join("")}</div></section></div><section class="finance-section"><h2>最近六個月收支趨勢</h2><div class="finance-trend">${trend.map(row=>`<div><span>${esc(row.month)}</span><div title="收入 ${money(row.income)}"><i class="income" style="height:${Math.max(2,row.income/max*100)}%"></i></div><div title="支出 ${money(row.expense)}"><i class="expense" style="height:${Math.max(2,row.expense/max*100)}%"></i></div><small>收 ${money(row.income)}<br>支 ${money(row.expense)}</small></div>`).join("")}</div></section>`;}
  function importPreview(){if(!ui.importPreview)return"";const preview=ui.importPreview;return `<section class="finance-import-preview ${preview.valid?"valid":"invalid"}"><h3>${preview.valid?"備份可讀取（僅預覽）":"備份無法匯入"}</h3>${preview.valid?`<div class="finance-summary-list">${FinanceBackup.COLLECTIONS.map(name=>`<div><span>${esc(name)}</span><strong>${preview.counts[name]}</strong></div>`).join("")}</div><p>本階段未開放 Restore；目前資料不會被覆寫。</p>`:`<ul>${preview.errors.slice(0,10).map(item=>`<li>${esc(item.message)}</li>`).join("")}</ul>`}${preview.warnings?.length?`<p>${preview.warnings.map(item=>esc(item.message)).join("；")}</p>`:""}</section>`;}
  function backgroundsPanel(){const active=ui.backgrounds.find(row=>row.active),prefs=backgroundPrefs();return `<section class="finance-section finance-background-summary"><div><small>APPEARANCE</small><h2>Finance 背景</h2><p>${active?`目前使用：${esc(active.name)}`:`內建主題：${esc(builtInBackgrounds.find(row=>row.id===prefs.theme)?.name||'極光湖泊')}`}。圖片只保存在本機，不包含在 JSON 備份。</p></div><button class="finance-button primary" data-finance-action="open-backgrounds">▧ 管理背景</button></section>`;}
  function backgroundModal(){const active=ui.backgrounds.find(row=>row.active),prefs=backgroundPrefs();return `<div class="finance-modal-backdrop finance-background-backdrop" data-finance-modal-backdrop><section class="finance-modal finance-background-modal" role="dialog" aria-modal="true" aria-labelledby="finance-background-title"><header><div><span>APPEARANCE</span><h2 id="finance-background-title" tabindex="-1" autofocus>背景設定</h2><p>選擇內建氛圍、管理本機圖片與調整閱讀對比。</p></div><button class="finance-modal-close" data-finance-action="close-modal" aria-label="關閉背景設定">×</button></header><div class="finance-background-scroll"><section><div class="finance-background-title"><h3>內建圖片</h3><small>使用 CSS 漸層，不需網路連線</small></div><div class="finance-background-grid built-in">${builtInBackgrounds.map(row=>`<button class="finance-background-choice theme-${row.className} ${!active&&prefs.theme===row.id?'active':''}" data-finance-action="select-built-in" data-theme="${row.id}" aria-pressed="${!active&&prefs.theme===row.id}"><i>${!active&&prefs.theme===row.id?'✓':''}</i><span>${esc(row.name)}${!active&&prefs.theme===row.id?'<small>目前使用</small>':''}</span></button>`).join('')}</div></section><section><div class="finance-background-title"><h3>我的圖片</h3><label class="finance-button primary">＋ 上傳圖片<input type="file" data-finance-background-input accept="image/png,image/jpeg,image/webp" hidden></label></div><p class="finance-background-help">支援 PNG、JPG、JPEG、WEBP，最大 10 MB。圖片 Blob 僅儲存在此裝置。</p><div class="finance-background-grid user">${ui.backgrounds.length?ui.backgrounds.map(row=>`<article class="finance-background-tile ${row.active?'active':''}"><button class="finance-background-choice" data-finance-action="select-background" data-id="${esc(row.id)}" aria-pressed="${row.active}" style="--thumb:url('${esc(ui.backgroundUrls.get(row.id)||'')}')"><i>${row.active?'✓':''}</i><span>${esc(row.name)}${row.active?'<small>目前使用</small>':''}</span></button><button class="finance-background-delete" data-finance-action="delete-background" data-id="${esc(row.id)}" aria-label="刪除背景 ${esc(row.name)}">刪除</button></article>`).join(''):empty("還沒有上傳圖片","你可以加入自己的生活照片作為背景。")}</div></section><section><div class="finance-background-title"><h3>純色主題與顯示</h3></div><form class="finance-display-settings" data-finance-form="background-settings"><fieldset><legend>背景模糊</legend><label><input type="radio" name="blur" value="false" ${prefs.blur?'':'checked'}> 關閉</label><label><input type="radio" name="blur" value="true" ${prefs.blur?'checked':''}> 開啟</label></fieldset><fieldset><legend>背景遮罩強度</legend>${[['weak','弱'],['medium','中'],['strong','強']].map(([value,label])=>`<label><input type="radio" name="overlay" value="${value}" ${prefs.overlay===value?'checked':''}> ${label}</label>`).join('')}</fieldset><button class="finance-button primary">套用顯示設定</button></form></section></div><footer><button class="finance-button" data-finance-action="default-background">恢復預設背景</button><button class="finance-button primary" data-finance-action="close-modal">完成</button></footer></section></div>`;}
  function aiSettingsCard(){if(productionJobBridge)return `<section class="finance-section finance-ai-settings"><div class="finance-section-head"><div><small>SUPABASE AI JOB BRIDGE</small><h2>AI 快速記帳連線</h2></div><span class="finance-ai-status ${ui.ai.status}" data-finance-host-status><i></i><span data-finance-host-status-text>${esc(aiStatusLabel())}</span></span></div><p>正式網站固定使用 Supabase Job Bridge，不接受任意遠端 Gateway URL，也不會直接連線 Ollama。家中 AI Host 只呼叫本機 <code>127.0.0.1:4181</code>。</p><footer><button type="button" class="finance-button" data-finance-action="launch-ai-host">開啟／重新檢查主機</button></footer></section>`;const config=aiSettings();return `<section class="finance-section finance-ai-settings"><div class="finance-section-head"><div><small>LOCAL AI GATEWAY</small><h2>AI 快速記帳設定</h2></div><span class="finance-ai-status ${ui.ai.status}"><i></i>${esc(aiStatusLabel())}</span></div><form data-finance-form="ai-settings"><div class="finance-form-grid">${field("provider","Provider",`<input name="provider" value="Finance AI Gateway" disabled>`,false)}${field("baseUrl","Gateway URL",`<input name="baseUrl" inputmode="url" value="${esc(config.baseUrl)}">`)}${field("timeout","Timeout（毫秒）",`<input name="timeout" type="number" min="1000" max="60000" step="1000" value="${esc(config.timeout)}">`)}</div><footer><button type="button" class="finance-button" data-finance-action="test-ollama">測試安全閘道</button><button class="finance-button primary">儲存 AI 設定</button></footer></form><p>瀏覽器不會直接連線 Ollama，也不能指定模型或 Prompt。只傳送目前輸入與解析所需的最小 active 名稱資料。</p></section>`;}
  const memoryFieldLabels={category:"分類",account:"帳戶",creditCard:"信用卡",merchant:"商家"},memoryMatchLabels={merchant:"商家完全相符",keyword:"包含關鍵字",phrase:"包含詞句"};
  function ruleMemoryPanel(){const rows=ui.ruleMemory.rules;return `<section class="finance-section finance-memory-panel" id="finance-rule-memory"><div class="finance-section-head"><div><small>PHASE 9 · USER-CONFIRMED ONLY</small><h2>已確認規則</h2></div><span class="finance-memory-state">${productionJobBridge?(ui.ruleMemory.state==="syncing"?"同步中":"本機優先同步"):"僅此裝置"}</span></div><p>規則只在你明確儲存後生效，只補分類、帳戶、信用卡或商家；金額與日期永遠不會被記憶。</p><div class="finance-actions"><button class="finance-button primary" data-finance-action="open-rule-memory">＋ 新增已確認規則</button>${productionJobBridge?`<button class="finance-button" data-finance-action="sync-rule-memory">同步規則</button>`:""}</div>${ui.ruleMemory.error?`<div class="finance-ai-error" role="alert">${esc(ui.ruleMemory.error)}</div>`:""}${rows.length?`<div class="finance-memory-list">${rows.map(row=>`<article class="finance-memory-row ${row.enabled?"":"disabled"}"><div><small>${esc(memoryMatchLabels[row.matchKind]||row.matchKind)}${row.scopeType?` · ${esc(transactionTypes[row.scopeType]||row.scopeType)}`:" · 所有類型"}</small><strong>${esc(row.matchValue)}</strong><span>→ ${esc(memoryFieldLabels[row.targetField]||row.targetField)}：${esc(row.targetLabelSnapshot)}</span></div><div><button class="finance-link" data-finance-action="toggle-rule-memory" data-id="${esc(row.id)}">${row.enabled?"停用":"啟用"}</button><button class="finance-link" data-finance-action="edit-rule-memory" data-id="${esc(row.id)}">編輯</button><button class="finance-link danger" data-finance-action="delete-rule-memory" data-id="${esc(row.id)}">刪除</button></div></article>`).join("")}</div>`:empty("尚無已確認規則","系統不會從交易歷史自動學習；請由你明確新增。")}</section>`;}
  function ruleTargetOptions(rule){const selected=!rule?.targetField?"":rule.targetField!=="merchant"?`${rule.targetField}|${rule.targetEntityId||""}`:"merchant|";const group=(label,fieldName,rows)=>`<optgroup label="${label}">${rows.map(row=>{const value=`${fieldName}|${row.id}`;return `<option value="${esc(value)}" ${selected===value?"selected":""}>${esc(row.name)}</option>`;}).join("")}</optgroup>`;return `<option value="" ${selected?"":"selected"}>請選擇</option>${group("分類","category",activeCategories())}${group("帳戶","account",activeAccounts())}${group("信用卡","creditCard",activeCards())}<option value="merchant|" ${selected==="merchant|"?"selected":""}>商家名稱（使用下方名稱）</option>`;}
  function ruleMemoryModal(){const row=ui.modal?.row||{},editing=Boolean(row.id);return `<div class="finance-modal-backdrop"><section class="finance-modal finance-memory-modal" role="dialog" aria-modal="true" aria-labelledby="finance-memory-title"><span>USER-CONFIRMED RULE</span><h2 id="finance-memory-title">${editing?"編輯":"新增"}已確認規則</h2><p>只有按下「確認儲存」才會建立規則；系統不會自動學習。</p><form data-finance-form="rule-memory"><input type="hidden" name="id" value="${esc(row.id||"")}"><div class="finance-form-grid">${field("matchKind","符合方式",`<select name="matchKind"><option value="keyword" ${row.matchKind==="keyword"||!row.matchKind?"selected":""}>包含關鍵字</option><option value="phrase" ${row.matchKind==="phrase"?"selected":""}>包含詞句</option><option value="merchant" ${row.matchKind==="merchant"?"selected":""}>商家完全相符</option></select>`)}${field("matchValue","觸發文字",`<input name="matchValue" maxlength="120" required value="${esc(row.matchValue||"")}" placeholder="例如：公司午餐">`)}${field("scopeType","適用交易類型",`<select name="scopeType"><option value="">所有類型</option>${Object.entries(transactionTypes).map(([value,label])=>`<option value="${value}" ${row.scopeType===value?"selected":""}>${label}</option>`).join("")}</select>`)}${field("target","要補上的資料",`<select name="target" required>${ruleTargetOptions(row)}</select>`)}${field("targetLabel","商家名稱（只在目標選商家時使用）",`<input name="targetLabel" maxlength="120" value="${esc(row.targetField==="merchant"?row.targetLabelSnapshot:"")}" placeholder="例如：中油">`)}</div><p class="finance-memory-confirm">確認：這項規則只補缺少欄位，不會覆蓋你輸入的內容，也不會記憶金額或日期。</p><footer><button type="button" class="finance-button" data-finance-action="close-modal">取消</button><button class="finance-button primary">確認儲存</button></footer></form></section></div>`;}
  function settingsPage(){return `${pageHead("設定","理財偏好與資料安全",`<button class="finance-button" data-finance-action="open-backgrounds">▧ 更換背景</button>`)}<form class="finance-form-card finance-settings-form" data-finance-form="settings"><div class="finance-form-grid">${field("baseCurrency","基礎貨幣（只影響顯示）",`<select name="baseCurrency"><option value="TWD" ${setting("baseCurrency","TWD")==="TWD"?"selected":""}>TWD</option><option value="USD" ${setting("baseCurrency")==="USD"?"selected":""}>USD</option><option value="JPY" ${setting("baseCurrency")==="JPY"?"selected":""}>JPY</option></select>`,false)}${field("firstDayOfWeek","週起始日",`<select name="firstDayOfWeek"><option value="1" ${Number(setting("firstDayOfWeek",1))===1?"selected":""}>週一</option><option value="0" ${Number(setting("firstDayOfWeek",1))===0?"selected":""}>週日</option></select>`,false)}${field("locale","Locale",`<select name="locale"><option value="zh-TW" ${setting("locale","zh-TW")==="zh-TW"?"selected":""}>zh-TW</option><option value="en-US" ${setting("locale")==="en-US"?"selected":""}>en-US</option><option value="ja-JP" ${setting("locale")==="ja-JP"?"selected":""}>ja-JP</option></select>`,false)}</div><footer><button class="finance-button primary">儲存設定</button></footer></form>${aiSettingsCard()}${ruleMemoryPanel()}<section class="finance-section"><h2>備份與匯入檢查</h2><p>匯出包含帳戶、信用卡、分類、交易與設定；背景圖片 Blob 會排除。</p><div class="finance-actions"><button class="finance-button primary" data-finance-action="export-backup">匯出理財資料</button><label class="finance-button">選擇備份並預覽<input type="file" data-finance-import-input accept="application/json,.json" hidden></label></div>${importPreview()}</section>${backgroundsPanel()}`;}
  function modal(){if(!ui.modal)return"";if(ui.modal.type==="backgrounds")return backgroundModal();if(ui.modal.type==="rule-memory")return ruleMemoryModal();if(ui.modal.type==="transaction-preview"){const row=ui.modal.draft,label=transactionLabel(row);return `<div class="finance-modal-backdrop"><section class="finance-modal" role="dialog" aria-modal="true" aria-labelledby="finance-modal-title"><span>寫入前確認</span><h2 id="finance-modal-title">確認${transactionTypes[row.type]}</h2><dl><dt>日期</dt><dd>${esc(row.date)}</dd><dt>類型</dt><dd>${transactionTypes[row.type]}</dd><dt>金額</dt><dd>${money(row.amount)}</dd><dt>明細</dt><dd>${esc(label.title)}${label.account?` · ${esc(label.account)}`:""}</dd><dt>備註</dt><dd>${esc(row.note||"無")}</dd>${row.refundOfTransactionId?'<dt>退款來源</dt><dd>已指定原始消費 '+esc(row.refundOfTransactionId)+'，退款將沖回原消費月份預算</dd>':""}</dl>${ui.modal.exceedsOutstanding?`<p class="finance-form-error" role="alert">繳款金額高於目前未繳；請再次核對後再確認寫入。</p>`:""}<footer><button class="finance-button" data-finance-action="close-modal">返回修改</button><button class="finance-button primary" data-finance-action="confirm-transaction">${ui.modal.exceedsOutstanding?"確認超額繳款並寫入":"確認寫入"}</button></footer></section></div>`;}const {kind,row}=ui.modal,labels={"delete-transaction":["刪除這筆交易","刪除後無法復原。"],"archive-account":["封存這個帳戶","歷史交易與餘額仍會保留。"],"archive-card":["封存這張信用卡","歷史刷卡與繳款仍會保留。"],"archive-category":["封存這個分類","歷史交易仍會顯示原分類。"],"delete-rule-memory":["刪除這項已確認規則","刪除會建立同步墓碑，防止其他裝置還原舊規則。"],"delete-background":["刪除這張背景圖片",row?.active?"目前使用中的背景會先切回預設，再從本機刪除。":"圖片將從此裝置永久刪除，不影響任何帳務資料。"]},[title,text]=labels[kind];return `<div class="finance-modal-backdrop"><section class="finance-modal" role="alertdialog" aria-modal="true"><span>此動作需要確認</span><h2>${title}？</h2><p>${esc(row.name||row.matchValue||row.note||row.date||"")}</p><small>${text}</small><footer><button class="finance-button" data-finance-action="close-modal">取消</button><button class="finance-button danger" data-finance-action="confirm-destructive">確認</button></footer></section></div>`;}
  function holdingsPage(){return holdings.render();}
  function budgetPage(){
    if(!ui.budget.ownerId){
      return `${pageHead("PERSONAL FINANCE","預算管理")}
        <section class="finance-section" role="alert">
          <h3>預算需要本人身分驗證</h3>
          <p>${esc(ui.budget.error||"請重新登入後查看預算。")}</p>
          <p>為保護帳號隱私，本頁暫不顯示舊使用者的預算或消費統計。</p>
        </section>`;
    }
    return FinanceBudgetUi.render({
      month:ui.budget.month,rows:ui.budget.rows,transactions:ui.transactions,
      categories:ui.categories,accounts:ui.accounts,creditCards:ui.cards,
      editScope:ui.budget.editScope,deleteId:ui.budget.deleteId,
      ledgerSyncState:ui.sync.state,syncState:ui.budget.syncState,
      cloudEnabled:budgetCloudEnabled,syncMessage:ui.budget.syncMessage,
      defaults:ui.budget.defaultsState==="synced"?ui.budget.defaults:[],
      defaultsState:ui.budget.defaultsState,defaultsMessage:ui.budget.defaultsMessage,
      busy:ui.budget.busy||ui.budget.syncing,error:ui.budget.error
    });
  }
  function goalsPage(){
    const ready=ui.goals.state==="synced"&&Boolean(ui.goals.ownerId);
    const base=typeof FinanceGoalsP3Ui==="undefined"
      ?'<section class="finance-section">目標介面尚未載入。</section>'
      :FinanceGoalsP3Ui.render({report:ready?ui.goals.report:null,state:ui.goals.state});
    const forms=typeof FinanceGoalsP5Ui==="undefined"?"":FinanceGoalsP5Ui.render({
      enabled:ready&&ui.goals.report?.writeEnabled===true,month:ui.goals.month,goals:ready?ui.goals.rows:[],
      plan:ready?ui.goals.plan:null,accounts:ready?ui.accounts:[]});
    const feedback=(ui.goals.report?.writeEnabled===true?'<p class="finance-goals-safety-note" role="status">已登入本人帳號可直接儲存規劃，不會執行真正匯款或交易。</p>':'<p class="finance-goals-safety-note" role="status">目前只能查詢，尚未啟用目標寫入功能。</p>')+
      (ui.goals.error?'<p role="alert">目標讀取或寫入尚未完成，請確認本人登入與雲端服務。</p>':"");
    return `<div class="finance-actions"><button type="button" class="finance-button" data-finance-action="goals-refresh" ${ui.goals.loading?"disabled":""}>重新讀取雲端目標</button></div>`+base+feedback+forms;
  }
  function content(){if(ui.financeHidden)return `<div class="finance-stage"><div class="finance-body"><p role="alert">登入身分已變更，原帳本與輸入已隱藏。請以本人帳號重新載入。</p></div></div>`;const pages={overview,transactions:transactionsPage,accounts:accountsPage,cards:cardsPage,categories:categoriesPage,reports:reportsPage,budgets:budgetPage,goals:goalsPage,holdings:holdingsPage,settings:settingsPage};holdings.setActive(ui.view==="holdings"||ui.view==="overview");return `${rail()}<div class="finance-stage">${header()}<div class="finance-body">${alerts()}${ui.loading&&!ui.loaded?loading():(pages[ui.view]||overview)()}</div></div>${modal()}`;}
  function render(){scheduleLoad();ensureVoiceController();return `<section class="finance-workspace" data-finance-root aria-labelledby="finance-title">${content()}</section>`;}
  function formObject(form){const data=Object.fromEntries(new FormData(form));if(form.elements.includeInAssets)data.includeInAssets=form.elements.includeInAssets.checked;return data;}
  function showErrors(form,errors){form.querySelectorAll("[data-error]").forEach(node=>node.textContent=errors[node.dataset.error]||"");const first=Object.keys(errors)[0];form.elements[first]?.focus();}
  async function saveEntity(form,kind,validator,repository){const parsed=validator(formObject(form),{accounts:activeAccounts()});if(!parsed.valid)return showErrors(form,parsed.errors);try{if(ui.edit?.id)await repository.update(ui.edit.id,parsed.value);else await repository.create(parsed.value);financeSync.schedule();ui.edit=null;await reload(`${kind}已儲存。`);}catch(error){console.error(`Finance ${kind} save failed`,error);ui.error=FinanceUiModel.userError(error);update();}}
  async function parseDraftTest(form){ui.draftTestInput=form.elements.draftJson.value;ui.draftTestResult=null;ui.draftTestValidation=null;ui.draftTestDryRun=null;ui.draftTestError="";try{const input=JSON.parse(ui.draftTestInput),refs=aiReferences();ui.draftTestResult=FinanceDraft.resolveFinanceDraftReferences(input,refs);ui.draftTestValidation=FinanceDraftValidator.validateFinanceDraftForCommit(ui.draftTestResult.draft,{references:refs,transactions:ui.transactions});if(ui.draftTestValidation.commitEligible)ui.draftTestDryRun=await financeCommitController.commit(ui.draftTestValidation,{dryRun:true});}catch(error){ui.draftTestError=error instanceof SyntaxError?"JSON 格式不正確，未進行解析。":error.message||"Draft 驗證失敗。";}update();}
  function applyDraftResult(result){if(!result?.valid)return;const formDraft=FinanceDraft.applyFinanceDraftToForm(result);ui.view="transactions";ui.edit={kind:"transaction",id:""};ui.draft={...formDraft};ui.aiDraftApplied={source:result.draft.source,confidence:result.draft.confidence};ui.modal=null;update();queueMicrotask(()=>document.querySelector('[data-finance-form="transaction"] input[name="amount"]')?.focus());}
  function applyDraftTest(){applyDraftResult(ui.draftTestResult);}
  async function confirmAiTransaction(){if(!ui.ai.validation?.commitEligible||ui.ai.committed||ui.ai.loading)return;ui.ai.loading=true;ui.ai.error="";update();try{const outcome=await financeCommitController.commit(ui.ai.validation,{dryRun:false});if(outcome.status==="committed"){ui.ai.committed=outcome.transaction;ui.ai.dryRun=null;await reload(`已確認記帳：${transactionTypes[outcome.payload.type]||outcome.payload.type} ${money(outcome.payload.amount)}；雲端同步將在背景進行。`);}else if(outcome.code==="duplicate_transaction")ui.ai.error="偵測到短時間內相同交易，已阻止重複入帳。";}catch(error){ui.ai.error=error?.code==="COMMIT_FAILED"?`正式入帳失敗：${error.message}`:(error?.message||"正式入帳失敗，沒有寫入帳本。");}finally{ui.ai.loading=false;update();}}
  function ollamaMessage(error){return {TIMEOUT:"等待家中 AI 回應逾時，沒有寫入帳本。",JOB_EXPIRED:"AI 工作已逾期。",JOB_NOT_FOUND:"找不到這筆 AI 工作。",JOB_ENQUEUE_FAILED:"無法建立 AI 工作，請檢查登入狀態與雲端連線。",JOB_READ_FAILED:"無法讀取 AI 工作狀態。",JOB_CLAIM_FAILED:"家中 AI 主機無法領取工作。",AI_HOST_FAILED:"家中 AI 主機處理失敗，沒有寫入帳本。",JOB_BRIDGE_ERROR:"Supabase AI Job Bridge 暫時不可用。",INTERNAL_ERROR:"AI 工作發生內部錯誤，沒有寫入帳本。",OLLAMA_TIMEOUT:"家中模型處理逾時。",CONNECTION_FAILED:"家中 AI Host 無法連線 Finance AI Gateway。",GATEWAY_ERROR:"Finance AI Gateway 回應失敗。",AUTH_REQUIRED:"登入狀態已失效，請重新登入。",AUTH_INVALID:"登入驗證失敗，請重新登入。",USER_NOT_ALLOWED:"此帳號沒有 Finance AI 使用權限。",OLLAMA_UNAVAILABLE:"家中 Ollama 目前不可用。",MODEL_OUTPUT_INVALID:"AI 回傳結果未通過安全驗證。",RATE_LIMITED:"AI 請求過於頻繁，請稍後再試。",BUSY:"家中 AI 正在處理其他請求，請稍後再試。",CANCELLED:"已取消 AI 工作。"}[error?.code]||"Supabase AI Job Bridge 暫時不可用。";}
  function applyHostAvailability(availability){ui.host.availability=availability;ui.ai.status=["online","busy"].includes(availability?.state)?"connected":availability?.state==="stale"?"stale":"disconnected";}
  const hostHeartbeatHealthy=()=>["online","busy"].includes(ui.host.availability?.state);
  function jobFailureMessage(errorCode){const message=ollamaMessage({code:errorCode||"AI_PROCESS_FAILED"});return hostHeartbeatHealthy()?`家中 AI 主機在線，但本次 AI 處理失敗：${message}`:message;}
  function updateHostStatusIndicators(){for(const indicator of document.querySelectorAll("[data-finance-host-status]")){indicator.className=`finance-ai-status ${ui.ai.status}`;const label=indicator.querySelector("[data-finance-host-status-text]");if(label)label.textContent=aiStatusLabel();}}
  async function startBrowserHost(){
    if(!aiHostMode||ui.host.instance)return;
    try{
      const host=FinanceAIHost.createFinanceAIHost({gatewaySettings:localGatewaySettings()});
      ui.host.instance=host;
      host.subscribe(state=>{ui.host.state=state;ui.host.error=state.lastError?ollamaMessage(state.lastError):"";update();});
      await host.start();ui.ai.status="connected";ui.ai.error="";
      const wakeHost=()=>void host.wake();
      document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")wakeHost();});
      addEventListener("focus",wakeHost);addEventListener("online",wakeHost);addEventListener("pageshow",wakeHost);
      addEventListener("beforeunload",()=>void host.stop(),{once:true});
    }catch(error){ui.host.error=ollamaMessage(error);ui.ai.status="disconnected";ui.ai.error=ui.host.error;}
    update();
  }
  async function refreshOllamaStatus({silent=false}={}){ui.ai.status="checking";if(!silent)update();try{if(productionJobBridge&&!aiHostMode){applyHostAvailability(await FinanceAIJobConnector.checkHostStatus());if(!silent)ui.ai.error=ui.ai.status==="disconnected"?"家中 AI 主機目前離線；工作可送出並等待主機上線。":ui.ai.status==="stale"?"家中 AI 主機可能暫時休眠；尚未過期的工作會等待主機恢復。":"";}else{await FinanceAIGatewayConnector.checkGatewayHealth(aiHostMode?localGatewaySettings():aiSettings());ui.ai.models=[];ui.ai.status="connected";ui.ai.error="";}}catch(error){ui.ai.models=[];ui.ai.status="disconnected";if(!silent)ui.ai.error=ollamaMessage(error);}if(silent&&productionJobBridge&&!aiHostMode)updateHostStatusIndicators();else update();}
  function scheduleHostRechecks(){for(const timer of hostLaunchTimers)clearTimeout(timer);hostLaunchTimers=[3000,8000,15000].map(delay=>setTimeout(()=>void refreshOllamaStatus({silent:false}),delay));}
  function launchOrRefreshAiHost(){
    if(!productionJobBridge||aiHostMode||ui.ai.status==="connected")return void refreshOllamaStatus();
    const result=FinanceAIHostLauncher.launch();
    if(result.launched){ui.ai.error="";ui.notice="正在請 Windows 開啟專用 AI Host；瀏覽器若詢問，請允許開啟。";update();scheduleHostRechecks();return;}
    void refreshOllamaStatus().then(()=>{if(ui.ai.status!=="connected"){ui.ai.error=result.reason==="mobile_device"?"手機網頁無法直接啟動家中電腦；請確認家中電腦已開機並登入 Windows。AI Host 會在 Windows 登入後自動啟動。":"這台裝置未安裝理財 AI Host 啟動器；請在家中 Windows 電腦執行啟動設定。";update();}});
  }
  function stopHostStatusRefresh(){if(hostStatusTimer)clearInterval(hostStatusTimer);hostStatusTimer=null;}
  function startHostStatusRefresh(){if(!productionJobBridge||aiHostMode)return;void refreshOllamaStatus({silent:true});if(!hostStatusTimer)hostStatusTimer=setInterval(()=>void refreshOllamaStatus({silent:true}),12000);if(!hostStatusEventsInstalled){hostStatusEventsInstalled=true;document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")void refreshOllamaStatus({silent:true});});addEventListener("pagehide",stopHostStatusRefresh);}}
  function validateAdvancedDraft(draft,parsed={}){const preferredEntityIds=parsed.ruleResult?.memory?.targetEntityIds||{};return FinanceDraftValidator.validateFinanceDraftForCommit(draft,{references:aiReferences(),transactions:ui.transactions,preferredEntityIds,lockedFields:parsed.ruleResult?.lockedFields||parsed.lockedFields||[],lockedDraft:parsed.ruleResult?.draft||draft,issues:[...(parsed.ruleResult?.issues||[]),...(parsed.aiResult?.issues||[]),...(parsed.issues||[])]});}
  function advancedCorrection(input){
    const patch={},after=String(input).split(/改成|改為|更正為|調整為/).slice(1).join(" ")||String(input),amount=FinanceAmountParser.parseFinanceAmount(after),date=FinanceDateParser.parseFinanceDate(after,{currentDate:FinanceUiModel.localDate()});
    if(/卡費(?:繳|付款)|繳(?:交|納)?.*(?:卡費|信用卡)|(?:卡費|信用卡).*(?:繳|付款)/.test(after))patch.type="credit_card_payment";
    else if(/刷卡|信用卡消費|卡片消費/.test(after))patch.type="credit_card_purchase";
    else if(/支出|消費/.test(after))patch.type="expense";else if(/收入|薪水|薪資/.test(after))patch.type="income";
    if(amount.amount!=null)patch.amount=amount.amount;
    if(date.date&&date.source!=="date:default-today")Object.assign(patch,{date:date.date,dateToken:date.dateToken});
    const account=activeAccounts().find(row=>[row.name,...(row.aliases||[])].some(name=>name&&after.includes(name))),card=activeCards().find(row=>[row.name,...(row.aliases||[])].some(name=>name&&after.includes(name))),category=activeCategories().find(row=>[row.name,...(row.aliases||[])].some(name=>name&&after.includes(name)));
    if(account){if(patch.type==="credit_card_payment")Object.assign(patch,{fromAccount:account.name,account:null});else Object.assign(patch,{account:account.name,fromAccount:null,creditCard:null});}
    if(card)Object.assign(patch,{creditCard:card.name,account:null});
    if(category)patch.category=category.name;
    return patch;
  }
  async function parseAdvancedCommand(input){
    ui.advanced.busy=true;ui.advanced.message="";ui.advanced.query=null;ui.ai.error="";ui.ai.controller=new AbortController();update();
    try{
      const routed=await FinanceCommandRouter.route(input);
      if(routed.intent==="QUERY_LEDGER"){
        const parsed=FinanceLedgerQuery.parse(input,{currentDate:FinanceUiModel.localDate()});ui.advanced.query=parsed.ok?FinanceLedgerQuery.execute(parsed.query,{transactions:ui.transactions,accounts:ui.accounts,creditCards:ui.cards,categories:ui.categories,syncState:ui.sync.state}):parsed;ui.advanced.message=ui.advanced.query.ok?"查詢完成；帳本沒有任何寫入。":"查詢條件不夠明確，請補充名稱。";return;
      }
      if(routed.intent==="CANCEL_DRAFT"){const result=advancedSession.cancel(input);ui.advanced.message=result.ok?"候選交易已取消，沒有寫入帳本。":"無法唯一找到要取消的候選交易。";return;}
      if(routed.intent==="MODIFY_DRAFT"){
        const patch=advancedCorrection(input);if(!Object.keys(patch).length){ui.advanced.message="沒有辨識到可修改的金額、日期、分類或付款來源。";return;}
        const result=advancedSession.modify(input,patch,{validate:draft=>FinanceDraftValidator.validateFinanceDraftForCommit(draft,{references:aiReferences(),transactions:ui.transactions})});ui.advanced.message=result.ok?"候選交易已更新並重新安全驗證。":"無法唯一找到要修改的候選交易。";return;
      }
      if(routed.intent!=="ADD_TRANSACTIONS"){ui.advanced.message=routed.intent==="HELP"?"你可以一次說多筆記帳、修改第幾筆、取消某筆，或查詢今天／本月帳本。":"無法判斷這句指令；請改用更明確的記帳、修改、取消或查詢說法。";return;}
      const batchId=globalThis.crypto?.randomUUID?.()||`${Date.now()}-${advancedSession.list().length}`,result=await FinanceMultiTransactionParser.parse(input,{sessionId:`${advancedSession.sessionId}:${batchId}`,parseDraft:async text=>{const response=await FinanceDraft.generateConstrainedFinanceDraft(text,aiReferences(),activeAiSettings(),{currentDate:FinanceUiModel.localDate(),memoryRules:ui.ruleMemory.rules,signal:ui.ai.controller.signal,connector:activeAiConnector(),onStatus:job=>{ui.ai.jobStatus={pending:"等待家中 AI 主機",processing:"家中 AI 處理中",completed:"已收到 AI 結果",failed:"本次 AI 處理失敗",cancelled:"已取消"}[job.status]||job.status;update();}});return {...response,lockedFields:response.ruleResult.lockedFields,issues:[...response.ruleResult.issues,...response.aiResult.issues]};},validateDraft:(draft,parsed)=>validateAdvancedDraft(draft,parsed)});
      if(!result.ok){ui.advanced.message=result.code==="TOO_MANY_TRANSACTIONS"?"一次最多整理 10 筆交易，請分批輸入。":"沒有找到可整理的交易。";return;}
      advancedSession.add(result.candidates);ui.advanced.message=`已整理 ${result.candidates.length} 筆候選交易；請逐筆檢查後按確認。`;ui.ai.input="";
    }catch(error){ui.ai.error=error?.code==="SESSION_LIMIT_EXCEEDED"?"目前暫存已達 20 筆，請先確認、取消或清除。":ollamaMessage(error);}
    finally{ui.advanced.busy=false;ui.ai.controller=null;update();}
  }
  async function confirmAdvancedDraft(draftId){ui.advanced.busy=true;ui.advanced.message="";update();const result=await advancedBasket.confirm(draftId);ui.advanced.busy=false;if(result.ok){await readAll();ui.advanced.message=result.idempotent?"這筆已經記帳，不會重複建立。":"已建立正式交易；雲端同步將在背景進行。";}else ui.advanced.message=result.code==="NOT_COMMIT_ELIGIBLE"?"這筆尚未通過安全驗證，不能入帳。":"入帳失敗；已保留候選，可稍後重試。";update();}
  async function confirmAllAdvanced(){ui.advanced.busy=true;ui.advanced.message="";update();const result=await advancedBasket.confirmAll();ui.advanced.busy=false;if(result.committed)await readAll();ui.advanced.message=result.failed?`已完成 ${result.committed} 筆，${result.failed} 筆失敗並保留待重試。`:`已確認 ${result.committed} 筆 READY 交易；其他狀態未寫入。`;update();}
  function editAdvancedDraft(form){const data=formObject(form),row=advancedSession.get(data.draftId);if(!row)return;const patch={amount:data.amount?Number(data.amount):null,date:data.date||null},[kind,name]=String(data.payment||"").split("|");if(kind==="account"){if((patch.type||row.draft.type)==="credit_card_payment"){patch.fromAccount=name;patch.account=null;}else{patch.account=name;patch.fromAccount=null;}patch.creditCard=null;if(row.draft.type==="credit_card_purchase")patch.type="expense";}if(kind==="creditCard"){patch.creditCard=name;patch.account=null;if(row.draft.type==="expense")patch.type="credit_card_purchase";}advancedSession.modify(`第${row.index+1}筆`,patch,{validate:draft=>FinanceDraftValidator.validateFinanceDraftForCommit(draft,{references:aiReferences(),transactions:ui.transactions})});ui.advanced.message="候選交易已更新並重新安全驗證。";update();}
  async function parseAiText(form){
    if(voiceActive()){ui.voice.error="請先停止語音輸入，確認文字後再解析。";updateVoiceIndicators();return;}
    const input=formObject(form).aiText?.trim();
    if(!input){ui.ai.error="請先輸入一段記帳文字。";update();return;}
    if(ui.advanced.enabled)return void parseAdvancedCommand(input);
    ui.ai.input=input;ui.ai.loading=true;ui.ai.error="";ui.ai.result=null;ui.ai.validation=null;ui.ai.phase3=null;ui.ai.committed=null;ui.ai.dryRun=null;ui.ai.jobStatus="";ui.ai.controller=new AbortController();update();
    try{
      const refs=aiReferences(),response=await FinanceDraft.generateConstrainedFinanceDraft(input,refs,activeAiSettings(),{currentDate:FinanceUiModel.localDate(),memoryRules:ui.ruleMemory.rules,signal:ui.ai.controller.signal,connector:activeAiConnector(),onStatus:job=>{ui.ai.jobStatus={pending:"等待家中 AI 主機",processing:"家中 AI 處理中",completed:"已收到 AI 結果",failed:"本次 AI 處理失敗",cancelled:"已取消"}[job.status]||job.status;update();}});
      ui.ai.phase3=response;
      const preferredEntityIds=response.ruleResult.memory?.targetEntityIds||{};
      ui.ai.result=FinanceDraft.resolveFinanceDraftReferences(response.draft,refs,{preferredEntityIds});
      ui.ai.validation=FinanceDraftValidator.validateFinanceDraftForCommit(response.draft,{references:refs,transactions:ui.transactions,preferredEntityIds,lockedFields:response.ruleResult.lockedFields,lockedDraft:response.ruleResult.draft,issues:[...response.ruleResult.issues,...response.aiResult.issues]});
      const aiIssue=response.aiResult.issues[0],validation=ui.ai.validation;
      if(productionJobBridge&&aiIssue){try{applyHostAvailability(await FinanceAIJobConnector.checkHostStatus());}catch{}ui.ai.error=jobFailureMessage(response.aiResult.errorCode);}else if(!productionJobBridge)ui.ai.status=aiIssue==="ai_unavailable"?"disconnected":"connected";if(!aiIssue&&productionJobBridge)ui.ai.jobStatus="已完成";
      if(validation.commitEligible){
        const outcome=await financeCommitController.commit(validation,{dryRun:!aiAutoEntryEnabled});
        if(outcome.status==="committed"){
          ui.ai.committed=outcome.transaction;
          await reload(`已安全記帳：${transactionTypes[outcome.payload.type]||outcome.payload.type} ${money(outcome.payload.amount)}`);
        }else if(outcome.status==="dry_run"){
          ui.ai.dryRun=outcome;
        }else if(outcome.code==="duplicate_transaction"){
          ui.ai.error="偵測到短時間內相同交易，已阻止重複入帳。";
        }
      }else if(validation.status==="blocked"){
        ui.ai.error=validation.invalidFields[0]?.message||"安全驗證未通過，沒有寫入帳本。";
      }else if(validation.status==="needs_input"){
        if(productionJobBridge&&aiIssue){}
        else if(aiIssue==="ai_timeout")ui.ai.error="本機模型回應逾時，已保留規則解析結果，沒有寫入帳本。";
        else if(aiIssue==="ai_cancelled")ui.ai.error="已取消本機模型解析。";
        else if(aiIssue==="ai_unavailable"&&!productionJobBridge)ui.ai.error="無法連線本機模型，已保留規則解析結果，沒有寫入帳本。";
        else if(aiIssue==="ai_invalid_json"||aiIssue==="ai_empty_response")ui.ai.error="模型回傳格式無法使用，已保留規則解析結果，沒有寫入帳本。";
        else ui.ai.error="Draft 仍有未確定欄位，請查看結果並補充。";
      }else if(validation.warnings.length){
        ui.ai.error="Draft 已通過必要驗證，但含安全警告，請先人工確認。";
      }
    }catch(error){
      if(productionJobBridge){try{applyHostAvailability(await FinanceAIJobConnector.checkHostStatus());}catch{}ui.ai.error=jobFailureMessage(error?.code);}else{ui.ai.error=error?.code==="COMMIT_FAILED"?`正式入帳失敗：${error.message}`:ollamaMessage(error);if(error?.code==="CONNECTION_FAILED")ui.ai.status="disconnected";}
    }finally{ui.ai.loading=false;ui.ai.controller=null;if(productionJobBridge&&!aiHostMode)await refreshOllamaStatus({silent:true});update();}
  }
  async function saveAiSettings(form){try{const data=formObject(form),config=FinanceAIGatewayConnector.normalizeSettings({baseUrl:data.baseUrl,timeout:Number(data.timeout)});await Promise.all([FinanceStorage.settings.set("aiProvider","finance-gateway"),FinanceStorage.settings.set("aiGatewayUrl",config.baseUrl),FinanceStorage.settings.set("aiGatewayTimeout",config.timeout)]);await reload("Finance AI Gateway 設定已儲存。");await refreshOllamaStatus();}catch(error){ui.ai.error=ollamaMessage(error);update();}}
  async function saveRuleMemory(form){try{const data=formObject(form),existing=ui.ruleMemory.rules.find(item=>item.id===data.id),[targetField,targetEntityId=""]=String(data.target||"").split("|"),collections={category:ui.categories,account:ui.accounts,creditCard:ui.cards},entity=(collections[targetField]||[]).find(row=>String(row.id)===targetEntityId),targetLabelSnapshot=targetField==="merchant"?String(data.targetLabel||"").trim():entity?.name;if(!targetField||!targetLabelSnapshot)throw new Error("請選擇有效的目標資料；商家目標必須填寫名稱。");const value={matchKind:data.matchKind,matchValue:data.matchValue,scopeType:data.scopeType||null,targetField,targetEntityId:targetField==="merchant"?null:targetEntityId,targetLabelSnapshot,enabled:existing?.enabled!==false,source:"user_confirmed"};if(data.id)await ruleMemoryStore.update(data.id,value);else await ruleMemoryStore.create(value);ruleMemorySync.schedule();ui.modal=null;await reload("已確認規則已儲存；只有缺少欄位時才會套用。");}catch(error){ui.error=error.message||"規則無法儲存。";update();}}
  async function toggleRuleMemory(id){try{const row=ui.ruleMemory.rules.find(item=>item.id===id);if(!row)return;await ruleMemoryStore.setEnabled(id,!row.enabled);ruleMemorySync.schedule();await reload(row.enabled?"規則已停用。":"規則已啟用。");}catch(error){ui.error=error.message||"規則狀態無法更新。";update();}}
  async function deleteRuleMemory(id){try{await ruleMemoryStore.remove(id);ruleMemorySync.schedule();ui.modal=null;await reload("規則已刪除並保留同步墓碑，避免其他裝置還原舊規則。");}catch(error){ui.error=error.message||"規則無法刪除。";update();}}
  function submitTransaction(form){const raw=formObject(form),parsed=FinanceUiModel.validateTransactionDraft(raw,{accounts:ui.accounts,categories:ui.categories,creditCards:ui.cards,transactions:ui.transactions});if(!parsed.valid)return showErrors(form,parsed.errors);const outstandingNow=parsed.value.type==="credit_card_payment"?FinanceDomain.calculateCreditCardOutstanding(parsed.value.creditCardId,ui.transactions):0,exceedsOutstanding=parsed.value.type==="credit_card_payment"&&parsed.value.amount>outstandingNow;ui.draft=parsed.value;ui.modal={type:"transaction-preview",draft:parsed.value,exceedsOutstanding};update();}
  async function confirmTransaction(){try{if(ui.edit?.id)await FinanceStorage.transactions.update(ui.edit.id,ui.modal.draft);else await FinanceStorage.transactions.create(ui.modal.draft);financeSync.schedule();ui.edit=null;ui.draft=null;ui.aiDraftApplied=null;ui.modal=null;await reload("交易已儲存；雲端同步將在背景進行。");}catch(error){console.error("Finance transaction save failed",error);ui.modal=null;ui.error=FinanceUiModel.userError(error);update();}}
  async function destructive(){const {kind,row}=ui.modal;if(kind==="delete-rule-memory")return void deleteRuleMemory(row.id);try{if(kind==="delete-transaction")await FinanceStorage.transactions.delete(row.id);if(kind==="archive-account")await FinanceStorage.accounts.archive(row.id);if(kind==="archive-card")await FinanceStorage.creditCards.archive(row.id);if(kind==="archive-category")await FinanceStorage.categories.archive(row.id);if(kind==="delete-background"){if(row.active)await FinanceStorage.backgrounds.clearActive();await FinanceStorage.backgrounds.delete(row.id);}if(kind!=="delete-background")financeSync.schedule();ui.modal=null;await reload(kind==="delete-transaction"?"交易已刪除；雲端同步將在背景進行。":kind==="delete-background"?"背景圖片已從本機刪除。":"資料已封存；雲端同步將在背景進行。");}catch(error){console.error("Finance destructive action failed",error);ui.modal=null;ui.error=FinanceUiModel.userError(error);update();}}
  async function saveSettings(form){try{const data=formObject(form);await Promise.all([FinanceStorage.settings.set("baseCurrency",data.baseCurrency),FinanceStorage.settings.set("firstDayOfWeek",Number(data.firstDayOfWeek)),FinanceStorage.settings.set("locale",data.locale)]);await reload("設定已儲存。基礎貨幣只改變顯示，不進行匯率換算。");}catch(error){ui.error=FinanceUiModel.userError(error);update();}}
  async function exportBackup(){try{const backup=await FinanceStorage.exportBackup(),blob=new Blob([JSON.stringify(backup,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download=`lizhi-finance-backup-${FinanceUiModel.localDate()}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);ui.notice="理財備份已匯出。";}catch(error){ui.error=FinanceUiModel.userError(error);}update();}
  async function readImport(file){try{ui.importPreview=FinanceBackup.createImportPreview(await file.text());ui.notice=ui.importPreview.valid?"備份驗證完成，目前僅提供安全預覽。":"";ui.error=ui.importPreview.valid?"":"備份驗證失敗，未寫入任何資料。";}catch(error){ui.error="無法讀取備份檔案。";}update();}
  async function validateImage(file){if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw new Error("只支援 PNG、JPG、JPEG 或 WEBP 圖片。");if(file.size>10*1024*1024)throw new Error("圖片大小不能超過 10MB。");if(!file.size)throw new Error("圖片檔案是空的。");const url=URL.createObjectURL(file);try{await new Promise((resolve,reject)=>{const image=new Image();image.onload=resolve;image.onerror=()=>reject(new Error("圖片內容無法讀取，請選擇其他檔案。"));image.src=url;});}finally{URL.revokeObjectURL(url);}}
  async function uploadBackground(file){try{await validateImage(file);const row=await FinanceStorage.backgrounds.create({name:file.name.replace(/\.[^.]+$/,"").slice(0,60)||"我的背景",imageBlob:file,mimeType:file.type,active:false,createdAt:new Date().toISOString()});await FinanceStorage.backgrounds.setActive(row.id);await reload("背景已儲存並套用。");ui.modal={type:"backgrounds"};update();}catch(error){console.error("Finance background upload failed",error);ui.error=error.message||FinanceUiModel.userError(error);update();}}
  async function selectBuiltIn(theme){try{await Promise.all([FinanceStorage.backgrounds.clearActive(),FinanceStorage.settings.set("backgroundTheme",theme)]);await reload("內建背景已套用。");ui.modal={type:"backgrounds"};update();}catch(error){ui.error=FinanceUiModel.userError(error);update();}}
  async function saveBackgroundSettings(form){const data=formObject(form);try{await Promise.all([FinanceStorage.settings.set("backgroundBlur",data.blur==="true"),FinanceStorage.settings.set("backgroundOverlay",data.overlay)]);await reload("背景顯示設定已套用。");ui.modal={type:"backgrounds"};update();}catch(error){ui.error=FinanceUiModel.userError(error);update();}}
  function budgetError(error){
    const message=String(error?.message||"預算操作未完成。");
    ui.budget.error=message==="BUDGET_SCHEMA_MISSING"
      ?"預算本機儲存尚未升級，不能寫入。":message;
    update();
  }
  async function syncBudgetNow(){
    if(!budgetCloudEnabled)return {ok:false,state:"disabled"};
    if(ui.budget.syncing||ui.budget.busy)return {ok:false,state:"busy"};
    const targetMonth=ui.budget.month,ownerId=ui.budget.ownerId;
    if(!ownerId)return {ok:false,state:"auth_required"};
    ui.budget.syncing=true;ui.budget.syncState="syncing";ui.budget.syncMessage="";
    update();
    try{
      if(await FinanceBudgetOwner.requireOwner()!==ownerId)
        throw new Error("BUDGET_IDENTITY_CHANGED");
      const result=await budgetSync.sync({month:targetMonth});
      if(result.state==="auth_required"){
        ui.budget.rows=[];ui.budget.ownerId=null;
        ui.budget.error="預算同步期間身分失效；本機預算已隱藏。請重新登入。";
      }else if(ui.budget.month===targetMonth){
        await readBudgets();
      }
      if(ui.budget.month===targetMonth){
        ui.budget.syncState=result.state;
        ui.budget.syncMessage=result.ok?"預算已依登入身分完成雲端同步。":
          result.state==="pending"?"存在版本衝突或未送出的本機預算，沒有覆寫。":
          "預算同步未完成，本機修改會保留；請檢查登入與連線狀態。";
      }
      return result;
    }catch(error){
      const why=String(error?.code||error?.message||"BUDGET_SYNC_FAILED");
      ui.budget.syncState=why.includes("AUTH")||why.includes("IDENTITY")?"auth_required":"error";
      ui.budget.syncMessage="預算同步未完成，本機修改會保留（"+why+"）。";
      if(ui.budget.syncState==="auth_required"){
        ui.budget.rows=[];ui.budget.ownerId=null;
      }
      return {ok:false,state:ui.budget.syncState};
    }finally{
      ui.budget.syncing=false;
      update();
      // If the month changed during an in-flight request, sync the new month.
      if(budgetCloudEnabled&&ui.budget.ownerId&&ui.budget.month!==targetMonth)
        queueMicrotask(()=>void syncBudgetNow());
    }
  }
  async function saveBudget(form){
    if(ui.budget.busy)return;
    let scope,amount,categoryId;
    try{
      const data=formObject(form);
      scope=String(data.scope||"");amount=FinanceBudgetUi.parseAmount(data.amount);
      categoryId=FinanceBudgetUi.parseScope(scope);
      if(categoryId!==null&&!activeCategories("expense").some(x=>x.id===categoryId))
        throw new Error("請先選擇有效的支出分類。");
    }catch(error){budgetError(error);return;}
    ui.budget.busy=true;ui.budget.error="";update();
    try{
      await FinanceBudgetLocalStore.save({month:ui.budget.month,categoryId,amount,currency:"TWD"});
      await readBudgets();
      ui.budget.editScope=scope;ui.budget.deleteId=null;
      ui.notice=budgetCloudEnabled?"預算已保存，本機與雲端將同步。":"預算已儲存在本機。雲端預算服務尚未啟用，暫不提供跨裝置同步。";
    }catch(error){budgetError(error);}
    finally{ui.budget.busy=false;update();
      if(budgetCloudEnabled&&!ui.budget.error)void syncBudgetNow();
    }
  }
  async function saveFutureBudgetDefault(host){
    if(ui.budget.busy||ui.budget.syncing||ui.budget.defaultsState!=="synced")return;
    let scope,categoryId,amount,firstMonth;
    try{
      const form=host.querySelector('[data-finance-form="budget"]');
      if(!form)throw new Error("未找到預算表單。");
      const data=formObject(form);scope=String(data.scope||"");
      categoryId=FinanceBudgetUi.parseScope(scope);
      if(categoryId!==null&&!activeCategories("expense").some(x=>x.id===categoryId))
        throw new Error("只允許有效的支出分類。");
      amount=FinanceBudgetUi.parseAmount(data.amount);
      firstMonth=FinanceBudgetUi.shiftMonth(ui.budget.month,1);
    }catch(error){budgetError(error);return;}
    ui.budget.busy=true;ui.budget.error="";update();
    try{
      const existing=ui.budget.defaults.find(x=>(x.category_id??null)===categoryId);
      await FinanceBudgetDefaults.save({categoryId,amount,startMonth:firstMonth,
        expectedVersion:existing?.version??0});
      await loadBudgetDefaults({force:true});
      if(ui.budget.defaultsState!=="synced")throw new Error("預設已提交但讀回未確認，請重試讀取，勿重複建立。");
      ui.budget.defaultsMessage="預設額度自 "+firstMonth+" 起供未設定月份使用，不會覆寫既有單月額度。";
    }catch(error){ui.budget.error="未來月份預設未確認："+String(error?.code||error?.message||"請重試讀取");}
    finally{ui.budget.busy=false;update();}
  }
  async function disableFutureBudgetDefault(host){
    if(ui.budget.busy||ui.budget.syncing||ui.budget.defaultsState!=="synced")return;
    let categoryId;
    try{
      const form=host.querySelector('[data-finance-form="budget"]');
      categoryId=FinanceBudgetUi.parseScope(String(formObject(form).scope||""));
      const previous=ui.budget.defaults.find(x=>(x.category_id??null)===categoryId&&!x.disabled_at);
      if(!previous)throw new Error("此項目前沒有啟用的預設額度。");
      ui.budget.busy=true;update();
      await FinanceBudgetDefaults.disable({categoryId,expectedVersion:previous.version});
      await loadBudgetDefaults({force:true});
      ui.budget.defaultsMessage="未來月份預設已停用，原月份額度與歷史交易不受影響。";
    }catch(error){ui.budget.error="停用預設未確認："+String(error?.code||error?.message);}
    finally{ui.budget.busy=false;update();}
  }
  async function copyPreviousBudgets(){
    if(ui.budget.busy)return;
    let source;
    try{source=FinanceBudgetUi.shiftMonth(ui.budget.month,-1);}
    catch(error){budgetError(error);return;}
    const exists=new Set(ui.budget.rows.filter(x=>!x.deletedAt&&x.month===ui.budget.month)
      .map(x=>FinanceBudgetUi.scopeOf(x.categoryId??null)));
    const candidates=ui.budget.rows.filter(x=>x.month===source&&!x.deletedAt&&x.currency==="TWD"
      &&(x.categoryId===null||activeCategories("expense").some(c=>c.id===x.categoryId))
      &&!exists.has(FinanceBudgetUi.scopeOf(x.categoryId??null)));
    if(!candidates.length){ui.notice="上月沒有可新增的預算，或本月已有相同項目。";update();return;}
    ui.budget.busy=true;ui.budget.error="";update();
    let copied=0;
    try{
      for(const b of candidates){
        await FinanceBudgetLocalStore.save({
          month:ui.budget.month,currency:"TWD",categoryId:b.categoryId??null,amount:b.amount
        });
        copied++;
      }
      ui.notice="已複製 "+copied+" 筆上月預算到本月（僅本機）；未覆寫本月既有額度。";
    }catch(error){ui.budget.error="已複製 "+copied+" 筆，其餘未完成："+String(error?.message||"儲存失敗");}
    finally{await readBudgets();ui.budget.busy=false;update();
      if(budgetCloudEnabled&&!ui.budget.error)void syncBudgetNow();
    }
  }
  async function removeBudget(id){
    const row=ui.budget.rows.find(x=>x.id===id&&!x.deletedAt);
    if(!row||ui.budget.busy){ui.budget.deleteId=null;update();return;}
    ui.budget.busy=true;ui.budget.error="";update();
    try{await FinanceBudgetLocalStore.remove(id);await readBudgets();
      ui.notice="已移除預算額度（本機保留同步記錄），交易資料未變動。";
    }catch(error){budgetError(error);}
    finally{ui.budget.busy=false;ui.budget.deleteId=null;update();
      if(budgetCloudEnabled&&!ui.budget.error)void syncBudgetNow();
    }
  }
  function hideFinanceLedger(){
    ++financeIdentityEpoch;
    ui.accounts=[];ui.cards=[];ui.categories=[];ui.transactions=[];
    ui.edit=null;ui.draft=null;ui.aiDraftApplied=null;ui.modal=null;ui.importPreview=null;
    ui.ai.input="";ui.ai.result=null;ui.ai.validation=null;ui.ai.phase3=null;ui.ai.committed=null;ui.ai.dryRun=null;
    ui.ruleMemory.rules=[];ui.notice="";ui.financeHidden=true;
  }
  let budgetOwnerListenerInstalled=false;
  function installEvents(host){
    if(!budgetOwnerListenerInstalled&&globalThis.LizhiAuth?.client?.auth?.onAuthStateChange){
      budgetOwnerListenerInstalled=true;
      globalThis.LizhiAuth.client.auth.onAuthStateChange((event,session)=>{
        const nextOwner=session?.user?.id||null,identityChanged=nextOwner!==financeOwnerId;
        if(event==="SIGNED_OUT"||identityChanged){financeOwnerId=nextOwner;hideFinanceLedger();}
        if(identityChanged||event==="SIGNED_OUT"||ui.budget.ownerId&&session?.user?.id!==ui.budget.ownerId){
          FinanceBudgetOwner.invalidate();
          ui.budget.rows=[];ui.budget.ownerId=null;ui.budget.deleteId=null;
          ui.budget.defaults=[];ui.budget.defaultsOwner=null;ui.budget.defaultsState="auth_required";
          ui.budget.syncState="auth_required";ui.budget.syncMessage="";
          ui.goals.state="auth_required";ui.goals.report=null;
          ui.goals.rows=[];ui.goals.plan=null;ui.goals.ownerId=null;
          ui.budget.error="登入身分已變更，預算資料已隱藏。請重新登入或重新載入。";
          if(ui.loaded)update();
        }
        // Holdings are partitioned per owner on this device: re-scope on every identity change.
        if(event==="SIGNED_IN"||event==="SIGNED_OUT"||event==="USER_UPDATED"){
          if(event==="SIGNED_OUT")FinanceBudgetOwner.invalidate();
          void holdings.authChanged();
        }
      });
    }
    host.addEventListener("click",event=>{const target=event.target.closest("[data-holdings-action]");if(!target||!target.closest("[data-finance-root]"))return;event.preventDefault();void holdings.action(target.dataset.holdingsAction,target.dataset.id);});
    host.addEventListener("submit",event=>{const form=event.target.closest("[data-holdings-form]");if(!form||!form.closest("[data-finance-root]"))return;event.preventDefault();event.stopImmediatePropagation();void holdings.submit(form);});
    host.addEventListener("input",event=>{if(event.target.matches('[data-finance-form="ai-quick"] textarea[name="aiText"]'))ui.ai.input=event.target.value;});
    host.addEventListener("click",event=>{const target=event.target.closest("[data-route]");if(target?.closest("[data-finance-root]"))destroyVoiceController();},true);
    host.addEventListener("click",event=>{const target=event.target.closest("[data-finance-action]");if(!target||!target.closest("[data-finance-root]")||!["host-health","host-pause","host-resume"].includes(target.dataset.financeAction))return;event.preventDefault();event.stopImmediatePropagation();const action=target.dataset.financeAction;if(action==="host-pause")ui.host.instance?.pause();if(action==="host-resume")ui.host.instance?.resume();if(action==="host-health")void ui.host.instance?.health().then(()=>{ui.host.error="";ui.notice="本機 Gateway 健康檢查通過。";update();}).catch(error=>{ui.host.error=ollamaMessage(error);update();});},true);
    host.addEventListener("click",event=>{const target=event.target.closest("[data-finance-action]");if(!target||!target.closest("[data-finance-root]")||!["retry-finance-sync","confirm-ai-transaction"].includes(target.dataset.financeAction))return;event.preventDefault();event.stopImmediatePropagation();if(target.dataset.financeAction==="retry-finance-sync")void syncFinance();else void confirmAiTransaction();},true);
    // The page root itself carries data-finance-view (render bookkeeping); only real nav controls switch views.
    host.addEventListener("click",event=>{const target=event.target.closest("[data-finance-view]:not([data-finance-root]),[data-finance-action]");if(!target||!target.closest("[data-finance-root]"))return;event.preventDefault();event.stopImmediatePropagation();if(target.dataset.financeView){ui.view=target.dataset.financeView;
        if(ui.view==="goals"&&(ui.goals.state!=="synced"||Date.now()-ui.goals.loadedAt>300000))void loadGoals({force:true});ui.budget.deleteId=null;ui.edit=null;ui.draft=null;ui.aiDraftApplied=null;ui.modal=null;update();return;}const action=target.dataset.financeAction,id=target.dataset.id;
      if(action==="goals-refresh"){if(!ui.goals.loading)void loadGoals({force:true});return;}
      if(action==="budget-edit"){
        if(!ui.budget.busy){ui.budget.editScope=target.dataset.scope||"total";ui.budget.deleteId=null;update();
          queueMicrotask(()=>host.querySelector('[data-finance-form="budget"] input[name="amount"]')?.focus());}
        return;
      }
      if(action==="budget-month-shift"){
        try{ui.budget.month=FinanceBudgetUi.shiftMonth(ui.budget.month,Number(target.dataset.offset));ui.budget.editScope="total";ui.budget.deleteId=null;ui.budget.error="";}
        catch(error){ui.budget.error=String(error.message);}
        update();return;
      }
      if(action==="budget-default-save")return void saveFutureBudgetDefault(host);
      if(action==="budget-default-disable")return void disableFutureBudgetDefault(host);
      if(action==="budget-copy-previous")return void copyPreviousBudgets();
      if(action==="budget-sync")return void syncBudgetNow();
      if(action==="budget-remove-request"){ui.budget.deleteId=id;update();return;}
      if(action==="budget-remove-cancel"){ui.budget.deleteId=null;update();return;}
      if(action==="budget-remove-confirm")return void removeBudget(id);
      if(action==="toggle-advanced-mode"){ui.advanced.enabled=!ui.advanced.enabled;update();return;}if(action==="clear-advanced-session"){advancedSession.clear();ui.advanced.query=null;ui.advanced.message="已清除本次暫存，沒有影響帳本。";update();return;}if(action==="confirm-advanced-draft")return void confirmAdvancedDraft(id);if(action==="confirm-all-ready")return void confirmAllAdvanced();if(action==="cancel-advanced-draft"){const position=advancedSession.list().findIndex(row=>row.draftId===id);const result=position<0?{ok:false}:advancedSession.cancel(`第${position+1}筆`);ui.advanced.message=result.ok?"候選交易已取消，沒有寫入帳本。":"無法取消這筆候選交易。";update();return;}if(action==="view-rule-memory"){ui.view="settings";update();queueMicrotask(()=>document.querySelector("#finance-rule-memory")?.scrollIntoView({behavior:"smooth"}));return;}if(action==="open-rule-memory"){ui.lastFocus=target;ui.modal={type:"rule-memory",row:null};}if(action==="edit-rule-memory"){ui.lastFocus=target;ui.modal={type:"rule-memory",row:ui.ruleMemory.rules.find(item=>item.id===id)||null};}if(action==="toggle-rule-memory")return void toggleRuleMemory(id);if(action==="delete-rule-memory")ui.modal={kind:"delete-rule-memory",row:ui.ruleMemory.rules.find(item=>item.id===id)};if(action==="sync-rule-memory")return void syncRuleMemory();if(action==="toggle-voice"){toggleVoiceInput();return;}if(action==="dismiss-alert"){ui.error="";ui.notice="";}if(action==="open-backgrounds"){ui.lastFocus=target;ui.modal={type:"backgrounds"};}if(action==="quick-transaction"){ui.view="transactions";formEdit("transaction");const type=target.dataset.type,card=activeCards()[0];ui.draft={type,date:FinanceUiModel.localDate(),amount:"",note:""};if(["income","expense"].includes(type)){ui.draft.categoryId=activeCategories(type)[0]?.id||"";ui.draft.accountId=activeAccounts()[0]?.id||"";}if(type==="transfer"){ui.draft.fromAccountId=activeAccounts()[0]?.id||"";ui.draft.toAccountId=activeAccounts()[1]?.id||"";}if(type==="credit_card_purchase"){ui.draft.creditCardId=card?.id||"";ui.draft.categoryId=activeCategories("expense")[0]?.id||"";}if(type==="credit_card_payment"){ui.draft.creditCardId=card?.id||"";ui.draft.fromAccountId=card?.linkedPaymentAccountId||activeAccounts()[0]?.id||"";}}if(action==="cancel-edit"){ui.edit=null;ui.draft=null;ui.aiDraftApplied=null;}if(action==="focus-ai-input"){document.querySelector('[data-finance-form="ai-quick"] textarea')?.focus();}if(action==="cancel-ai"){ui.ai.controller?.abort();}if(action==="launch-ai-host")return void launchOrRefreshAiHost();if(action==="test-ollama")return void refreshOllamaStatus();if(action==="apply-ai-draft")return void applyDraftTest();if(action==="apply-ollama-draft"){applyDraftResult(ui.ai.result);return;}if(action==="focus-draft-form"){queueMicrotask(()=>document.querySelector('[data-finance-form="transaction"] input[name="amount"]')?.focus());}if(action==="clear-ai-draft"){ui.draft=null;ui.aiDraftApplied=null;}if(action==="new-account"){ui.view="accounts";formEdit("account");}if(action==="edit-account")formEdit("account",id);if(action==="new-card"){formEdit("card");update();return;}if(action==="edit-card")formEdit("card",id);if(action==="new-category")formEdit("category");if(action==="edit-category")formEdit("category",id);if(action==="new-transaction"){ui.view="transactions";formEdit("transaction");}if(action==="new-card-purchase"){ui.view="transactions";formEdit("transaction");ui.draft={type:"credit_card_purchase",date:FinanceUiModel.localDate(),creditCardId:id||activeCards()[0]?.id||"",categoryId:activeCategories("expense")[0]?.id||"",amount:"",note:""};}if(action==="new-card-payment"){ui.view="transactions";formEdit("transaction");const card=activeCards()[0];ui.draft={type:"credit_card_payment",date:FinanceUiModel.localDate(),creditCardId:card?.id||"",fromAccountId:card?.linkedPaymentAccountId||activeAccounts()[0]?.id||"",amount:"",note:""};}if(action==="edit-transaction")formEdit("transaction",id);if(action==="delete-transaction")ui.modal={kind:"delete-transaction",row:byId(ui.transactions,id)};if(action==="archive-account")ui.modal={kind:"archive-account",row:byId(ui.accounts,id)};if(action==="archive-card")ui.modal={kind:"archive-card",row:byId(ui.cards,id)};if(action==="archive-category")ui.modal={kind:"archive-category",row:byId(ui.categories,id)};if(action==="delete-background")ui.modal={kind:"delete-background",row:byId(ui.backgrounds,id)};if(action==="close-modal"){ui.modal=null;queueMicrotask(()=>ui.lastFocus?.isConnected&&ui.lastFocus.focus());}if(action==="select-built-in")return void selectBuiltIn(target.dataset.theme);if(action==="confirm-transaction")return void confirmTransaction();if(action==="confirm-destructive")return void destructive();if(action==="export-backup")return void exportBackup();if(action==="select-background")return void FinanceStorage.backgrounds.setActive(id).then(async()=>{await reload("背景已切換。");ui.modal={type:"backgrounds"};update();}).catch(error=>{ui.error=FinanceUiModel.userError(error);update();});if(action==="default-background")return void Promise.all([FinanceStorage.backgrounds.clearActive(),FinanceStorage.settings.set("backgroundTheme","aurora")]).then(async()=>{await reload("已恢復預設背景。");ui.modal={type:"backgrounds"};update();}).catch(error=>{ui.error=FinanceUiModel.userError(error);update();});update();},true);
    host.addEventListener("change",event=>{
      if(event.target.matches('[data-finance-form="budget"] select[name="scope"]')){
        ui.budget.editScope=event.target.value;
        ui.budget.deleteId=null;ui.budget.error="";
        update();return;
      }
      if(event.target.matches("[data-finance-budget-month]")){
        const candidate=event.target.value;
        try{FinanceBudgetUi.shiftMonth(candidate,0);ui.budget.month=candidate;
          ui.budget.editScope="total";ui.budget.deleteId=null;ui.budget.error="";}
        catch(error){ui.budget.error="請選擇有效的預算月份。";}
        update();return;
      }
      if(event.target.matches('[data-finance-form="transaction"] input[name="type"]')){const data=formObject(event.target.form),type=event.target.value;ui.draft={type,date:data.date,amount:data.amount,note:data.note||""};if(["income","expense"].includes(type)){ui.draft.categoryId=activeCategories(type)[0]?.id||"";ui.draft.accountId=activeAccounts()[0]?.id||"";}if(type==="transfer"){ui.draft.fromAccountId=activeAccounts()[0]?.id||"";ui.draft.toAccountId=activeAccounts()[1]?.id||"";}if(type==="credit_card_purchase"){ui.draft.creditCardId=activeCards()[0]?.id||"";ui.draft.categoryId=activeCategories("expense")[0]?.id||"";}if(type==="credit_card_payment"){const card=activeCards()[0];ui.draft.creditCardId=card?.id||"";ui.draft.fromAccountId=card?.linkedPaymentAccountId||activeAccounts()[0]?.id||"";}update();}if(event.target.matches("[data-finance-import-input]")&&event.target.files[0])readImport(event.target.files[0]);if(event.target.matches("[data-finance-background-input]")&&event.target.files[0])uploadBackground(event.target.files[0]);});
    host.addEventListener("submit",event=>{
      const form=event.target?.closest?.("[data-goals-form]");
      if(!form||!form.closest("[data-finance-root]"))return;
      event.preventDefault();event.stopImmediatePropagation();
      if(ui.goals.state!=="synced"||!ui.goals.ownerId||ui.goals.loading||
        ui.goals.report?.writeEnabled!==true)return;
      const type=form.dataset.goalsForm;
      const commandLabel={goal:"目標",allocation:"預留／釋出",salary:"薪水分配"}[type];
      if(!commandLabel)return;
      const controller=FinanceGoalsP5Ui.createController({
        provider:goalsClient,authenticated:true,
        goals:ui.goals.rows,plan:ui.goals.plan
      });
      void controller.submit(type,new FormData(form)).then(async()=>{
        ui.notice="目標操作已回傳保存收據，正在重新讀取雲端資料。";
        await loadGoals({force:true});
      }).catch(()=>{
        ui.goals.error="目標寫入失敗，請檢查本人登入、版本與功能開關。";
        update();
      });
    },true);
    host.addEventListener("submit",event=>{const form=event.target.closest("[data-finance-form]");if(!form)return;event.preventDefault();event.stopImmediatePropagation();const kind=form.dataset.financeForm;if(kind==="account")saveEntity(form,"帳戶",FinanceUiModel.validateAccountDraft,FinanceStorage.accounts);if(kind==="card")saveEntity(form,"信用卡",FinanceUiModel.validateCardDraft,FinanceStorage.creditCards);if(kind==="category")saveEntity(form,"分類",FinanceUiModel.validateCategoryDraft,FinanceStorage.categories);if(kind==="transaction")submitTransaction(form);if(kind==="draft-test")parseDraftTest(form);if(kind==="ai-quick")parseAiText(form);if(kind==="advanced-edit")editAdvancedDraft(form);if(kind==="ai-settings")saveAiSettings(form);if(kind==="rule-memory")saveRuleMemory(form);if(kind==="settings")saveSettings(form);if(kind==="budget")void saveBudget(form);if(kind==="background-settings")saveBackgroundSettings(form);if(kind==="filter"){ui.filters={...ui.filters,...formObject(form)};update();}},true);
    host.addEventListener("keydown",event=>{if(!ui.modal)return;if(event.key==="Escape"){event.preventDefault();ui.modal=null;update();queueMicrotask(()=>ui.lastFocus?.isConnected&&ui.lastFocus.focus());return;}if(event.key==="Tab"){const modal=host.querySelector('.finance-modal'),focusable=[...modal?.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')||[]];if(!focusable.length)return;const first=focusable[0],last=focusable.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}});
  }
  return Object.freeze({render,installEvents,reload});
})();
