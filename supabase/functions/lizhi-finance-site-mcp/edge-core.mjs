import {FINANCE_ACCOUNT_TOOLS,validateFinanceAccount} from "./finance-account-contract.mjs";
import {executeFinanceAccount} from "./finance-account-edge.mjs";
import {US_VALUATION_TOOL,validateUsValuation} from "./finance-us-valuation-contract.mjs";
import {executeUsValuation} from "./finance-us-valuation-edge.mjs";
import {FINANCE_HOLDING_WRITE_TOOLS,validateFinanceHoldingWrite} from "./finance-holdings-write-contract.mjs";
import {executeFinanceHoldingWrite} from "./finance-holdings-write-edge.mjs";
import {FINANCE_SITE_TOOLS,validateFinanceSiteTool,FINANCE_UI_SITE_TOOLS,validateFinanceUiTool,FINANCE_CLOUD_TOOLS,validateFinanceCloudTool} from "./site-contract.mjs";
import {FINANCE_BUDGET_TOOLS,validateFinanceBudgetTool} from "./finance-budget-contract.mjs";
import {executeFinanceBudget} from "./finance-budget-edge.mjs";
import {GOALS_CANDIDATE_MCP,executeGoalsCandidate} from "./finance-goals-p5-edge.mjs";
import {FINANCE_HOLDINGS_TOOLS,validateFinanceHoldingsTool} from "./finance-holdings-site-contract.mjs";
import {executeFinanceHoldings} from "./finance-holdings-site-edge.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX=/^[0-9a-f]{64,128}$/i;
const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEAD={"Cache-Control":"private, no-store","Pragma":"no-cache","X-Content-Type-Options":"nosniff"};
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const json=(value,status=200)=>Response.json(value,{status,headers:HEAD});
const rpc=(id,result)=>json({jsonrpc:"2.0",id,result});
const err=(id,code,message)=>json({jsonrpc:"2.0",id,error:{code,message}});
const fail=(id,code)=>rpc(id,{isError:true,content:[{type:"text",text:code}]});
const success=(id,value)=>rpc(id,{isError:false,content:[{type:"text",text:JSON.stringify(value)}],structuredContent:value});
const safeInt=n=>typeof n==="number"&&Number.isSafeInteger(n);
const pos=n=>safeInt(n)&&n>0?n:0;
const str=n=>typeof n==="string"?n.slice(0,100):"";
const id=n=>typeof n==="string"?n:"";
const active=v=>v.archived!==true&&!v.deletedAt;
async function equal(a,b) {
  if(!HEX.test(a)||!HEX.test(b))return false;
  const te=new TextEncoder();
  const x=new Uint8Array(await crypto.subtle.digest("SHA-256",te.encode(a)));
  const y=new Uint8Array(await crypto.subtle.digest("SHA-256",te.encode(b)));
  let delta=0;for(let i=0;i<x.length;i++)delta|=x[i]^y[i];
  return delta===0;
}
async function bodyJson(req,max=16384) {
  const declared=req.headers.get("content-length");
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>max))throw Error("BODY_TOO_LARGE");
  if(!req.body)throw Error("EMPTY_BODY");
  const reader=req.body.getReader(),parts=[];let bytes=0;
  try {
    for(;;) {
      const {done,value}=await reader.read();if(done)break;
      if(!value)continue;bytes+=value.byteLength;
      if(bytes>max)throw Error("BODY_TOO_LARGE");
      parts.push(value);
    }
  } finally {try{await reader.cancel()}catch{}}
  const buffer=new Uint8Array(bytes);let offset=0;
  for(const part of parts){buffer.set(part,offset);offset+=part.byteLength}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(buffer));
}
async function snapshot(db,owner) {
  const rows=[],page=250,max=5000;
  for(let offset=0;offset<max;offset+=page) {
    const {data,error}=await db.from("lizhi_finance_records")
      .select("kind,id,payload,updated_at")
      .eq("user_id",owner).is("deleted_at",null)
      .order("kind",{ascending:true}).order("id",{ascending:true})
      .range(offset,offset+page-1);
    if(error||!Array.isArray(data))throw Error("CLOUD_READ_FAILED");
    rows.push(...data);
    if(data.length<page)break;
    if(offset+page>=max)throw Error("CLOUD_ROW_LIMIT_EXCEEDED");
  }
  const out={accounts:[],creditCards:[],categories:[],transactions:[],latest_record_updated_at:null};
  const types=new Set(["accounts","creditCards","categories","transactions"]);
  for(const r of rows) {
    if(typeof r.updated_at==="string"&&(!out.latest_record_updated_at||r.updated_at>out.latest_record_updated_at))
      out.latest_record_updated_at=r.updated_at;
    if(!types.has(r.kind))continue;
    if(!obj(r.payload))throw Error("INVALID_RECORD");
    const v={...r.payload,id:r.id};
    if(!v.deletedAt)out[r.kind].push(v);
  }
  if(out.accounts.some(a=>!safeInt(a.initialBalance)))throw Error("INVALID_ACCOUNT");
  if(out.transactions.some(t=>!safeInt(t.amount)||t.amount<=0||typeof t.date!=="string"))
    throw Error("INVALID_TRANSACTION");
  return out;
}
function balance(a,txs) {
  let sum=a.initialBalance;const who=id(a.id);
  for(const t of txs){
    const v=pos(t.amount);
    if(t.type==="income"&&t.accountId===who)sum+=v;
    if(t.type==="expense"&&t.accountId===who)sum-=v;
    if(t.type==="transfer"&&t.fromAccountId===who)sum-=v;
    if(t.type==="transfer"&&t.toAccountId===who)sum+=v;
    if(t.type==="credit_card_payment"&&(t.fromAccountId===who||t.accountId===who))sum-=v;
  }
  if(!safeInt(sum))throw Error("OVERFLOW");
  return sum;
}
function due(card,txs) {
  let sum=0;for(const t of txs){
    if(t.creditCardId!==card)continue;
    if(t.type==="credit_card_purchase")sum+=pos(t.amount);
    if(t.type==="credit_card_payment")sum-=pos(t.amount);
  }
  if(!safeInt(sum))throw Error("OVERFLOW");
  return Math.max(0,sum);
}
function calculate(name,args,b) {
  if(name==="finance_status")return {counts:{accounts:b.accounts.length,cards:b.creditCards.length,categories:b.categories.length,transactions:b.transactions.length}};
  if(name==="finance_accounts")return {accounts:b.accounts.filter(active).map(a=>({
    id:id(a.id),name:str(a.name),currency:str(a.currency||"TWD"),balance:balance(a,b.transactions)
  }))};
  if(name==="finance_cards")return {credit_cards:b.creditCards.filter(active).map(c=>({
    id:id(c.id),name:str(c.name),outstanding:due(id(c.id),b.transactions)
  }))};
  if(name==="finance_month_summary") {
    const txs=b.transactions.filter(t=>t.date.startsWith(args.month));
    let income=0,ordinary=0,card=0,payment=0;
    const by=new Map(),labels=new Map(b.categories.map(c=>[id(c.id),str(c.name)]));
    for(const t of txs){
      const v=pos(t.amount);
      if(t.type==="income")income+=v;
      if(t.type==="expense")ordinary+=v;
      if(t.type==="credit_card_purchase")card+=v;
      if(t.type==="credit_card_payment")payment+=v;
      if(t.type==="expense"||t.type==="credit_card_purchase")by.set(id(t.categoryId),(by.get(id(t.categoryId))||0)+v);
    }
    if([income,ordinary,card,payment,...by.values()].some(x=>!safeInt(x))||!safeInt(income-ordinary-card))
      throw Error("OVERFLOW");
    return {month:args.month,income,expense:ordinary+card,ordinary_expense:ordinary,credit_card_purchases:card,
      credit_card_payments:payment,income_minus_expense:income-ordinary-card,
      by_category:[...by].map(([k,v])=>({category_id:k,category:labels.get(k)||"未分類",amount:v}))
        .sort((a,c)=>c.amount-a.amount)};
  }
  const names=new Map([...b.accounts,...b.creditCards,...b.categories].map(e=>[id(e.id),str(e.name)]));
  return {transactions:b.transactions.filter(t=>!args.month||t.date.startsWith(args.month))
    .sort((a,c)=>String(c.date).localeCompare(String(a.date))||String(c.createdAt||"").localeCompare(String(a.createdAt||"")))
    .slice(0,args.limit).map(t=>({
      id:id(t.id),date:str(t.date),type:str(t.type),amount:t.amount,
      category:names.get(id(t.categoryId))||null,
      account:names.get(id(t.accountId||t.fromAccountId))||null,
      to_account:names.get(id(t.toAccountId))||null,
      credit_card:names.get(id(t.creditCardId))||null
    }))};
}
/** Dedicated server-to-server Site gateway; never expose the bearer to the browser.
 * @param {Request} req
 * @param {{db:any,token:string,ownerUid:string,
 *  verifyBearer?:(supplied:string,expected:string)=>Promise<boolean>|boolean,
 *  goalToolsEnabled?:boolean,goalWritesEnabled?:boolean,
 *  verifyGoalsOwner?:(()=>Promise<boolean>|boolean)|null,
 *  holdingsToolsEnabled?:boolean,holdingsWritesEnabled?:boolean,verifyHoldingsOwner?:(()=>Promise<boolean>|boolean)|null,
 *  accountToolsEnabled?:boolean,accountWritesEnabled?:boolean,verifyAccountsOwner?:(()=>Promise<boolean>|boolean)|null,
 *  valuationWritesEnabled?:boolean,fetchQuotesImpl?:Function}} options
 */
export async function handleFinanceSiteRequest(req,{db,token,ownerUid,verifyBearer=equal,goalToolsEnabled=false,goalWritesEnabled=false,verifyGoalsOwner=null,
  holdingsToolsEnabled=false,holdingsWritesEnabled=false,verifyHoldingsOwner=null,fetchQuotesImpl=undefined,accountToolsEnabled=false,accountWritesEnabled=false,verifyAccountsOwner=null,valuationWritesEnabled=false}) {
  if(req.headers.has("origin"))return json({error:"BROWSER_ORIGIN_NOT_ALLOWED"},403);
  if(req.method!=="POST")return json({error:"POST_ONLY"},405);
  if(!HEX.test(token||"")||!UUID.test(ownerUid||"")||!db?.from)
    return json({error:"FINANCE_SITE_NOT_CONFIGURED"},503);
  const bearer=req.headers.get("authorization")||"";
  if(!bearer.startsWith("Bearer ")||!await verifyBearer(bearer.slice(7),token))
    return json({error:"FINANCE_SITE_BEARER_REQUIRED"},401);
  let frame;
  try{frame=await bodyJson(req)}
  catch(e){return e instanceof Error&&e.message==="BODY_TOO_LARGE"
    ?json({error:"FINANCE_BODY_TOO_LARGE"},413):err(null,-32700,"Malformed bounded JSON")}
  const requestId=typeof frame?.id==="string"||typeof frame?.id==="number"?frame.id:null;
  if(!obj(frame)||frame.jsonrpc!=="2.0"||typeof frame.method!=="string")
    return err(requestId,-32600,"Invalid JSON-RPC");
  if(frame.method==="notifications/initialized"||requestId===null)
    return new Response(null,{status:202,headers:HEAD});
  if(frame.method==="initialize")return rpc(requestId,{protocolVersion:"2025-06-18",
    capabilities:{tools:{listChanged:false}},serverInfo:{name:"lizhi-finance-private-site",version:"0.1.0"}});
  if(frame.method==="ping")return rpc(requestId,{});
  if(frame.method==="tools/list")return rpc(requestId,{tools:[...FINANCE_SITE_TOOLS,...FINANCE_CLOUD_TOOLS,...FINANCE_BUDGET_TOOLS,...(goalToolsEnabled?GOALS_CANDIDATE_MCP:[]),...(holdingsToolsEnabled===true?FINANCE_HOLDINGS_TOOLS:[]),...(holdingsToolsEnabled===true&&holdingsWritesEnabled===true?FINANCE_HOLDING_WRITE_TOOLS:[]),...(accountToolsEnabled===true?FINANCE_ACCOUNT_TOOLS:[]),...(holdingsToolsEnabled===true&&valuationWritesEnabled===true?[US_VALUATION_TOOL]:[])]});
  if(frame.method!=="tools/call")return err(requestId,-32601,"Method unavailable");
  const p=frame.params;
  if(!obj(p)||typeof p.name!=="string")return err(requestId,-32602,"Invalid tool call");
  if(FINANCE_ACCOUNT_TOOLS.some(t=>t.name===p.name)){
    if(accountToolsEnabled!==true)return fail(requestId,"ACCOUNTS_NOT_CONNECTED");
    let owner=false;try{owner=typeof verifyAccountsOwner==="function"&&await verifyAccountsOwner()===true}catch{}
    if(!owner)return fail(requestId,"ACCOUNTS_OWNER_NOT_AUTHORIZED");
    if(p.name!=="finance_account_list"&&accountWritesEnabled!==true)return fail(requestId,"ACCOUNTS_WRITES_DISABLED");
    const v=validateFinanceAccount(p.name,p.arguments??{});if(!v.ok)return fail(requestId,v.code);
    try{return success(requestId,await executeFinanceAccount({db,owner:ownerUid},p.name,v.args))}
    catch(e){const code=String(e?.code||"");return fail(requestId,/^ACCOUNTS_[A-Z_]+$/.test(code)?code:"ACCOUNTS_DEPENDENCY_UNAVAILABLE")}
  }
  if(GOALS_CANDIDATE_MCP.some(t=>t.name===p.name)){
    // The original private Site must authenticate the owner; the Edge separately
    // verifies the configured owner's currently active Auth account on every
    // Goals call. Site bearer alone is NOT sufficient to access Goals.
    if(!goalToolsEnabled)return fail(requestId,"GOALS_NOT_CONNECTED");
    if(typeof verifyGoalsOwner!=="function")
      return fail(requestId,"GOALS_OWNER_AUTH_UNAVAILABLE");
    let activeOwner=false;
    try{activeOwner=await verifyGoalsOwner()===true}catch{activeOwner=false}
    if(!activeOwner)return fail(requestId,"GOALS_OWNER_NOT_AUTHORIZED");
    const write=!GOALS_CANDIDATE_MCP.find(t=>t.name===p.name)?.annotations?.readOnlyHint;
    if(write&&goalWritesEnabled!==true)return fail(requestId,"GOALS_WRITES_DISABLED");
    const approvedWrite=write&&goalWritesEnabled===true;
    try{
      const result=await executeGoalsCandidate({db,owner:ownerUid,approvedWrite},p.name,p.arguments??{});
      return success(requestId,result);
    }catch(error){
      const allowed=new Set([
        "GOALS_INVALID_ARGS","GOALS_INVALID_MONTH","GOALS_INVALID_GOAL",
        "GOALS_INVALID_FUND","GOALS_INVALID_ALLOCATION","GOALS_UNBALANCED",
        "GOALS_VERSION_CONFLICT","GOALS_DUPLICATE_REQUEST","GOALS_NOT_FOUND",
        "GOALS_KIND_IMMUTABLE","GOALS_FUND_SCOPE_IMMUTABLE","GOALS_RESERVE_NOT_RELEASED",
        "GOALS_ACCOUNT_NOT_OWNED","GOALS_EXPLICIT_APPROVAL_REQUIRED",
        "GOAL_SOURCE_ALREADY_ALLOCATED","GOAL_RELEASE_SOURCE_INVALID",
        "GOAL_RESERVE_EXCEEDS_TARGET","GOAL_RELEASE_EXCEEDS_RESERVE",
        "GOALS_INVALID_LINES","GOALS_RECEIPT_INVALID","GOALS_REPORT_LIMIT",
        "GOALS_DEPENDENCY_UNAVAILABLE","GOALS_TOOL_UNKNOWN"
      ]);
      return fail(requestId,allowed.has(String(error?.code))?String(error.code):"GOALS_DEPENDENCY_UNAVAILABLE");
    }
  }
  if(p.name===US_VALUATION_TOOL.name){
    if(holdingsToolsEnabled!==true||valuationWritesEnabled!==true)return fail(requestId,"VALUATION_WRITES_DISABLED");
    let active=false;
    try{active=typeof verifyHoldingsOwner==="function"&&await verifyHoldingsOwner()===true;}catch{}
    if(!active)return fail(requestId,"HOLDINGS_OWNER_NOT_AUTHORIZED");
    const parsed=validateUsValuation(p.arguments??{});
    if(!parsed.ok)return fail(requestId,parsed.code);
    try{return success(requestId,await executeUsValuation({db,owner:ownerUid},parsed.args));}
    catch(error){const code=String(error?.code||"");return fail(requestId,/^VALUATION_[A-Z_]+$/.test(code)?code:"VALUATION_DEPENDENCY_UNAVAILABLE");}
  }
  if([...FINANCE_HOLDINGS_TOOLS,...FINANCE_HOLDING_WRITE_TOOLS].some(t=>t.name===p.name)){
    // P2 candidate, read-only. Disabled unless the deployment flag is set; like Goals, the Edge
    // re-verifies the configured owner's live Auth account on every call (Site bearer alone is not enough).
    if(holdingsToolsEnabled!==true)return fail(requestId,"HOLDINGS_NOT_CONNECTED");
    if(typeof verifyHoldingsOwner!=="function")return fail(requestId,"HOLDINGS_OWNER_AUTH_UNAVAILABLE");
    let activeOwner=false;
    try{activeOwner=await verifyHoldingsOwner()===true}catch{activeOwner=false}
    if(!activeOwner)return fail(requestId,"HOLDINGS_OWNER_NOT_AUTHORIZED");
    const write=FINANCE_HOLDING_WRITE_TOOLS.some(t=>t.name===p.name);
    if(write&&holdingsWritesEnabled!==true)return fail(requestId,"HOLDINGS_WRITES_DISABLED");
    const validated=write?validateFinanceHoldingWrite(p.name,p.arguments??{}):validateFinanceHoldingsTool(p.name,p.arguments??{});
    if(!validated.ok)return fail(requestId,validated.code);
    try{return success(requestId,await (write?executeFinanceHoldingWrite:executeFinanceHoldings)({db,owner:ownerUid,fetchQuotesImpl},p.name,validated.args));}
    catch(error){return fail(requestId,String(error?.code||"HOLDINGS_DEPENDENCY_UNAVAILABLE"));}
  }
  if(FINANCE_BUDGET_TOOLS.some(t=>t.name===p.name)){
    const validated=validateFinanceBudgetTool(p.name,p.arguments??{});
    if(!validated.ok)return fail(requestId,validated.code);
    try{
      const result=await executeFinanceBudget({db,owner:ownerUid},p.name,validated.args);
      return success(requestId,result);
    }catch(error){
      const code=String(error?.code||"");
      const allowed=[
        "BUDGET_VERSION_CONFLICT","BUDGET_DUPLICATE_REQUEST",
        "BUDGET_VALIDATION_ERROR","BUDGET_CATEGORY_NOT_FOUND",
        "BUDGET_SCOPE_IMMUTABLE","BUDGET_OWNER_REQUIRED",
        "BUDGET_INVALID_REMOTE_OWNER","BUDGET_INVALID_REMOTE_DATA",
        "BUDGET_RECEIPT_INVALID","BUDGET_RESULT_LIMIT",
        "BUDGET_DEPENDENCY_UNAVAILABLE"
      ];
      return fail(requestId,allowed.includes(code)?code:"BUDGET_DEPENDENCY_UNAVAILABLE");
    }
  }
  if(FINANCE_CLOUD_TOOLS.some(t=>t.name===p.name)) {
    const v=validateFinanceCloudTool(p.name,p.arguments??{});
    if(!v.ok)return fail(requestId,v.code);
    if(p.name==="finance_references"){
      try{
        const b=await snapshot(db,ownerUid);
        const listed=items=>items.filter(active).map(x=>({id:id(x.id),name:str(x.name)}));
        return success(requestId,{source:"supabase_synced_snapshot",accounts:listed(b.accounts),
          credit_cards:listed(b.creditCards),categories:b.categories.filter(active).map(x=>({
            id:id(x.id),name:str(x.name),type:str(x.type)})),
          notice:"僅限雲端已同步參照資料；不含本機尚未同步的帳戶或分類。"});
      }catch{return fail(requestId,"FINANCE_CLOUD_REFERENCES_UNAVAILABLE")}
    }
    if(!db?.rpc)return fail(requestId,"FINANCE_CLOUD_COMMIT_UNAVAILABLE");
    try{
      const {data,error}=await db.rpc("lizhi_finance_cloud_create_transaction",{
        p_owner:ownerUid,p_request_id:v.args.request_id,p_data:v.args.transaction});
      if(error){
        const safeCodes=[
          "FINANCE_CLOUD_FORBIDDEN","FINANCE_CLOUD_INVALID_PAYLOAD","FINANCE_CLOUD_UNKNOWN_FIELD",
          "FINANCE_CLOUD_INVALID_TYPE","FINANCE_CLOUD_INVALID_AMOUNT","FINANCE_CLOUD_INVALID_DATE",
          "FINANCE_CLOUD_INVALID_NOTE","FINANCE_CLOUD_INVALID_REFERENCE",
          "FINANCE_CLOUD_REFERENCE_FIELDS","FINANCE_CLOUD_ACCOUNT_NOT_FOUND",
          "FINANCE_CLOUD_FROM_ACCOUNT_NOT_FOUND","FINANCE_CLOUD_TO_ACCOUNT_NOT_FOUND",
          "FINANCE_CLOUD_CARD_NOT_FOUND","FINANCE_CLOUD_CATEGORY_NOT_FOUND",
          "FINANCE_CLOUD_CARD_OVERPAYMENT","FINANCE_CLOUD_REQUEST_ID_CONFLICT"];
        const code=safeCodes.find(x=>String(error.message||"").includes(x))||"FINANCE_CLOUD_COMMIT_REJECTED";
        return fail(requestId,code);
      }
      if(!obj(data)||!["created","already_created"].includes(data.status)||typeof data.id!=="string")
        return fail(requestId,"FINANCE_CLOUD_RECEIPT_INVALID");
      return success(requestId,{...data,committed:true,source:"supabase_cloud_ledger",
        note:"已寫入雲端帳本。開啟理財網站後需執行同步；不代表未同步的本機資料已更新。"});
    }catch{return fail(requestId,"FINANCE_CLOUD_COMMIT_UNCERTAIN_RETRY_SAME_REQUEST_ID")}
  }
  if(FINANCE_UI_SITE_TOOLS.some(t=>t.name===p.name))
    return fail(requestId,"FINANCE_UI_RETIRED_USE_CLOUD");
  const validated=validateFinanceSiteTool(p.name,p.arguments??{});
  if(!validated.ok)return fail(requestId,validated.code);
  try{
    const b=await snapshot(db,ownerUid);
    const result=calculate(p.name,validated.args,b);
    return success(requestId,{...result,source:"supabase_synced_snapshot",
      latest_record_updated_at:b.latest_record_updated_at,snapshot_read_at:new Date().toISOString(),
      read_only:true,notice:"僅查詢雲端同步快照，不含未同步的本機資料；最近紀錄修改時間不代表同步完成時間。"});
  }catch{return fail(requestId,"FINANCE_CLOUD_SNAPSHOT_UNAVAILABLE")}
}
