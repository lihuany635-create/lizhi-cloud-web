/* Holdings network client: live quotes via the owner-only Supabase Edge proxy, AI summary via the local Finance AI Gateway. */
(function(root,factory){
  "use strict";
  const api=factory(root);
  if(typeof module==="object"&&module.exports)module.exports=api;
  root.FinanceHoldingsQuotes=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(root){
  "use strict";
  const GATEWAY_URL="http://127.0.0.1:4181";
  const DEV_QUOTES_URL="http://127.0.0.1:4182/quotes";
  const messages={
    AUTH_REQUIRED:"請先登入立之雲端庫（即時股價與 AI 分析都需要本人登入）。",AUTH_INVALID:"登入狀態已失效，請重新登入。",USER_NOT_ALLOWED:"這個帳號沒有使用報價服務的權限。",
    NOT_CONFIGURED:"報價服務尚未設定完成（雲端函式未部署或缺少 Secret）。",ORIGIN_NOT_ALLOWED:"此網址不允許呼叫報價服務。",
    UPSTREAM_TIMEOUT:"證交所報價回應逾時，請稍後再試。",UPSTREAM_UNAVAILABLE:"暫時無法連到證交所報價。",TOO_MANY_CODES:"一次最多查詢 30 檔。",
    INVALID_CODE:"有股票代號格式不正確。",CONNECTION_FAILED:"無法連線到報價服務。",
    GATEWAY_UNAVAILABLE:"無法連線本機 Finance AI Gateway（請先執行「啟動理財AI」）。",OLLAMA_UNAVAILABLE:"本機模型未啟動。",OLLAMA_TIMEOUT:"本機模型回應逾時。",MODEL_OUTPUT_INVALID:"本機模型回覆格式不正確，請再試一次。",RATE_LIMITED:"請求太頻繁，稍後再試。"
  };
  const error=(code,status)=>Object.assign(new Error(messages[code]||`報價服務錯誤（${code}）`),{code,status});

  function quotesEndpoint(loc=root.location){
    const params=new URLSearchParams(loc?.search||"");
    const local=["127.0.0.1","localhost"].includes(loc?.hostname);
    if(local&&params.get("quotesDev")==="1")return {url:DEV_QUOTES_URL,auth:false};
    const base=String(root.LIZHI_SUPABASE_URL||"").replace(/\/$/,"");
    if(!base)throw error("NOT_CONFIGURED");
    return {url:`${base}/functions/v1/lizhi-finance-quotes`,auth:true};
  }
  async function accessToken(){
    const auth=root.LizhiAuth?.client?.auth;
    if(!auth?.getSession)throw error("AUTH_REQUIRED");
    const {data,error:err}=await auth.getSession();
    const token=data?.session?.access_token;
    if(err||!token)throw error("AUTH_REQUIRED");
    return token;
  }
  async function postJson(url,body,{token,apikey,timeout=12000,loopback=false}={}){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
    const headers={"content-type":"application/json"};
    if(token)headers.authorization=`Bearer ${token}`;
    if(apikey)headers.apikey=apikey;
    const options={method:"POST",headers,body:JSON.stringify(body),signal:controller.signal,cache:"no-store"};
    if(loopback)options.targetAddressSpace="loopback";
    let response;
    try{response=await fetch(url,options);}
    catch{throw error(controller.signal.aborted?"UPSTREAM_TIMEOUT":loopback?"GATEWAY_UNAVAILABLE":"CONNECTION_FAILED");}
    finally{clearTimeout(timer);}
    let payload={};try{payload=await response.json();}catch{}
    if(!response.ok||payload?.ok===false)throw error(payload?.error?.code||`HTTP_${response.status}`,response.status);
    return payload;
  }

  const PER_REQUEST=30;
  async function fetchQuotes(codes){
    const list=[...new Set(codes)];
    if(!list.length)return {quotes:{},missing:[],failed:[],fetchedAt:new Date().toISOString()};
    const endpoint=quotesEndpoint();
    const token=endpoint.auth?await accessToken():null;
    const out={quotes:{},missing:[],failed:[],fetchedAt:null,cached:true};let lastError=null,ok=0;
    // The Edge accepts at most 30 codes per call; larger portfolios go in sequential chunks.
    for(let i=0,batchSize=list.some(c=>/^(?:HK|US):/.test(c))?10:PER_REQUEST;i<list.length;i+=batchSize){
      const chunk=list.slice(i,i+batchSize);
      try{
        const data=await postJson(endpoint.url,{codes:chunk},{token,apikey:endpoint.auth?root.LIZHI_SUPABASE_PUBLISHABLE_KEY:null});
        Object.assign(out.quotes,data.quotes||{});out.missing.push(...(data.missing||[]));out.failed.push(...(data.failed||[]));
        out.fetchedAt=data.fetchedAt||out.fetchedAt;out.cached=out.cached&&!!data.cached;ok++;
      }catch(error){
        if(["AUTH_REQUIRED","AUTH_INVALID","USER_NOT_ALLOWED","NOT_CONFIGURED","ORIGIN_NOT_ALLOWED"].includes(error.code))throw error;
        lastError=error;out.failed.push(...chunk);
      }
    }
    if(!ok)throw lastError;
    out.fetchedAt=out.fetchedAt||new Date().toISOString();
    return out;
  }

  async function analyze(context,{baseUrl=GATEWAY_URL}={}){
    const token=await accessToken();
    const requestId=root.crypto?.randomUUID?root.crypto.randomUUID():`holdings-${Date.now()}`;
    const data=await postJson(`${baseUrl}/finance/holdings/analyze`,{task:"holdings_summary",requestId,context},{token,timeout:130000,loopback:true});
    return {summary:String(data.summary||""),points:Array.isArray(data.points)?data.points.map(String):[],elapsedMs:data.elapsedMs};
  }

  return Object.freeze({quotesEndpoint,fetchQuotes,analyze,messages});
});
