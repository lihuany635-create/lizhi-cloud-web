// Unpublished US portfolio candidate based on original Site v12 951e2dd1.
// UNPUBLISHED account candidate from original Site v9 source 66ae94a4.
// Candidate only; original v9 owner auth and server adapter retained.
// PRIVATE ChatGPT Site integration point. Include this file in the Sites server
// project and mount handleFinanceSiteMcp at POST /mcp. Not a browser module.
const EDGE="https://hrdzywkihfqggiwjgavi.supabase.co/functions/v1/lizhi-finance-site-mcp";
const hex=/^[0-9a-f]{64,128}$/i;
const mail=x=>typeof x==="string"?x.trim().toLowerCase():"";
const response=(code,status)=>Response.json({error:code},{status,headers:{"Cache-Control":"no-store"}});
/**
 * @param {Request} request
 * @param {Record<string,string>} env  Server-side only Sites secrets.
 * @param {{verifyOwner:(req:Request)=>Promise<string|null>,fetchImpl?:typeof fetch}} opts
 * verifyOwner MUST be bound to the actual Sites authenticated principal.
 * Never trust a client-supplied email header or JSON body. No fallback.
 */
export async function handleFinanceSiteMcp(request,env,opts={}) {
  if(request.method!=="POST")return response("POST_ONLY",405);
  // Never accept browser-origin MCP calls even if login cookies exist (CSRF).
  if(request.headers.has("origin"))return response("BROWSER_ORIGIN_NOT_ALLOWED",403);
  if(typeof opts.verifyOwner!=="function")return response("OWNER_CHECK_UNAVAILABLE",403);
  let authenticated;
  try{authenticated=await opts.verifyOwner(request)}catch{return response("OWNER_CHECK_FAILED",403)}
  if(!mail(authenticated)||mail(authenticated)!==mail(env?.SITE_FINANCE_OWNER_EMAIL))
    return response("OWNER_NOT_AUTHORIZED",403);
  const token=env?.LIZHI_FINANCE_SITE_MCP_TOKEN??"";
  if(!hex.test(token))return response("SITE_SECRET_NOT_CONFIGURED",503);
  const limit=16384;
  const declared=request.headers.get("content-length");
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>limit))
    return response("BODY_TOO_LARGE",413);
  let content;
  try {
    if(!request.body)return response("EMPTY_BODY",400);
    const reader=request.body.getReader();let bytes=0;const parts=[];
    try{for(;;){const {done,value}=await reader.read();if(done)break;
      if(!value)continue;bytes+=value.byteLength;
      if(bytes>limit)return response("BODY_TOO_LARGE",413);
      parts.push(value);
    }}finally{try{await reader.cancel()}catch{}}
    content=new Uint8Array(bytes);let offset=0;
    for(const part of parts){content.set(part,offset);offset+=part.byteLength}
  }catch{return response("INVALID_REQUEST_BODY",400)}
  // Fixed HTTPS upstream; owner identity is checked above by Sites itself.
  // No per-action passkey or model-supplied approval is required. The Edge
  // performs a second live owner-account check and independently gates Goals
  // writes with a disabled-by-default deployment setting.
  let writeFrame;
  try{writeFrame=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(content));}
  catch{return response("INVALID_REQUEST_BODY",400)}
  if(!writeFrame||typeof writeFrame!=="object"||Array.isArray(writeFrame))
    return response("INVALID_REQUEST_BODY",400);
  const headers=new Headers({
    "Authorization":"Bearer "+token,
    "Content-Type":"application/json",
    "Accept":"application/json"
  });
  let upstream;
  try {
    upstream=await (opts.fetchImpl??fetch)(EDGE,{
      method:"POST",headers,body:content,redirect:"manual"
    });
  }catch{return response("FINANCE_EDGE_UNREACHABLE",502)}
  if(upstream.status>=300&&upstream.status<400)
    return response("FINANCE_EDGE_REDIRECT_REJECTED",502);
  const out=new Headers({"Cache-Control":"private, no-store",
    "Content-Type":upstream.headers.get("content-type")||"application/json",
    "X-Content-Type-Options":"nosniff"});
  return new Response(upstream.body,{status:upstream.status,headers:out});
}


// Read-only Finance tool contract shared with the private ChatGPT Sites gateway.
// Never add arbitrary SQL, caller-supplied owner/user ID, or write methods here.
const obj = x => x !== null && typeof x === "object" && !Array.isArray(x);
const schema = (properties = {}, required = []) => ({
  type: "object", properties, required, additionalProperties: false
});
const month = {type:"string",pattern:"^20[0-9]{2}-(0[1-9]|1[0-2])$"};
export const FINANCE_SITE_TOOLS = Object.freeze([
  {name:"finance_status",description:"Read owner-scoped cloud Finance snapshot counts. Local unsynced data excluded.",inputSchema:schema(),annotations:{readOnlyHint:true}},
  {name:"finance_accounts",description:"Read owner-scoped account balances computed from the synchronized Finance ledger.",inputSchema:schema(),annotations:{readOnlyHint:true}},
  {name:"finance_cards",description:"Read owner-scoped credit card unpaid balances, excluding full card numbers.",inputSchema:schema(),annotations:{readOnlyHint:true}},
  {name:"finance_month_summary",description:"Read YYYY-MM income, expenses, card spending and card payments separately; card payment never doubles expenses.",inputSchema:schema({month},["month"]),annotations:{readOnlyHint:true}},
  {name:"finance_recent_transactions",description:"Read 1-20 recent transactions, without notes or full card numbers.",inputSchema:schema({limit:{type:"integer",minimum:1,maximum:20},month}),annotations:{readOnlyHint:true}},
]);
export function validateFinanceSiteTool(name,args) {
  if (!FINANCE_SITE_TOOLS.some(t=>t.name===name)) return {ok:false,code:"FINANCE_UNKNOWN_TOOL"};
  if (!obj(args)) return {ok:false,code:"FINANCE_INVALID_ARGS"};
  const keys = Object.keys(args);
  if (keys.length>2) return {ok:false,code:"FINANCE_INVALID_ARGS"};
  if (name==="finance_status" || name==="finance_accounts" || name==="finance_cards")
    return keys.length===0?{ok:true,args:{}}:{ok:false,code:"FINANCE_INVALID_ARGS"};
  if (name==="finance_month_summary")
    return keys.length===1 && typeof args.month==="string" && /^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(args.month)
      ? {ok:true,args:{month:args.month}}:{ok:false,code:"FINANCE_INVALID_MONTH"};
  if (keys.some(k=>!["limit","month"].includes(k))) return {ok:false,code:"FINANCE_INVALID_ARGS"};
  if (args.month!==undefined && (typeof args.month!=="string" || !/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(args.month)))
    return {ok:false,code:"FINANCE_INVALID_MONTH"};
  if (args.limit!==undefined && (!Number.isInteger(args.limit)||args.limit<1||args.limit>20))
    return {ok:false,code:"FINANCE_INVALID_LIMIT"};
  return {ok:true,args:{limit:args.limit??10,...(args.month?{month:args.month}:{})}};
}

// Cloud-first Finance: operates with the owner-scoped Supabase ledger even if all
// user browsers/computers are offline. Does not require Finance UI sessions.
const financeId={type:"string",minLength:1,maxLength:160};
const transactionFields={
  type:{type:"string",enum:["income","expense","transfer","credit_card_purchase","credit_card_payment"]},
  amount:{type:"integer",minimum:1,maximum:9007199254740991},
  date:{type:"string",pattern:"^20[0-9]{2}-[0-9]{2}-[0-9]{2}$"},
  accountId:financeId,fromAccountId:financeId,toAccountId:financeId,
  creditCardId:financeId,categoryId:financeId,
  note:{type:"string",maxLength:240}
};
export const FINANCE_CLOUD_TOOLS=Object.freeze([
  {name:"finance_references",description:"List active account, card and category IDs and names from the owner-owned synced ledger; use before creating a transaction. No PIN/card numbers/notes.",inputSchema:schema(),annotations:{readOnlyHint:true}},
  {name:"finance_create_transaction",description:"Immediately create one owner-owned transaction in the persistent cloud ledger, independent of browser or PC. User must have explicitly requested the entry. Supply a new UUID request_id for each distinct intent; retry same UUID only to resolve uncertain receipt. Five types: income, expense, transfer, credit_card_purchase, credit_card_payment. Payment is not an expense; overpayments are rejected.",inputSchema:schema({request_id:{type:"string",format:"uuid"},transaction:schema(transactionFields,["type","amount","date"])},["request_id","transaction"]),annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true}}
]);
const CLOUD_UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function validCloudDate(value) {
  if(typeof value!=="string"||!/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(value))return false;
  const [y,m,d]=value.split("-").map(Number);
  return m>=1&&m<=12&&d>=1&&d<=new Date(Date.UTC(y,m,0)).getUTCDate();
}
export function validateFinanceCloudTool(name,args) {
  if(!FINANCE_CLOUD_TOOLS.some(t=>t.name===name)||!obj(args))return {ok:false,code:"FINANCE_CLOUD_UNKNOWN_TOOL"};
  if(name==="finance_references")return Object.keys(args).length===0?{ok:true,args:{}}:{ok:false,code:"FINANCE_CLOUD_INVALID_ARGS"};
  if(Object.keys(args).sort().join(",")!=="request_id,transaction"||
    typeof args.request_id!=="string"||!CLOUD_UUID.test(args.request_id)||
    !obj(args.transaction))return {ok:false,code:"FINANCE_CLOUD_INVALID_ARGS"};
  const tx=args.transaction;
  if(Object.keys(tx).some(k=>!Object.hasOwn(transactionFields,k)))return {ok:false,code:"FINANCE_CLOUD_UNKNOWN_FIELD"};
  if(!["income","expense","transfer","credit_card_purchase","credit_card_payment"].includes(tx.type)||
    !Number.isSafeInteger(tx.amount)||tx.amount<=0||!validCloudDate(tx.date))
    return {ok:false,code:"FINANCE_CLOUD_INVALID_TRANSACTION"};
  for(const k of ["accountId","fromAccountId","toAccountId","creditCardId","categoryId"])
    if(Object.hasOwn(tx,k)&&(typeof tx[k]!=="string"||!tx[k].trim()||tx[k].length>160))
      return {ok:false,code:"FINANCE_CLOUD_INVALID_REFERENCE"};
  if(Object.hasOwn(tx,"note")&&(typeof tx.note!=="string"||tx.note.length>240))
    return {ok:false,code:"FINANCE_CLOUD_INVALID_NOTE"};
  const has=k=>Object.hasOwn(tx,k);
  const valid=(
    (["income","expense"].includes(tx.type)&&has("accountId")&&has("categoryId")&&!has("fromAccountId")&&!has("toAccountId")&&!has("creditCardId"))||
    (tx.type==="transfer"&&has("fromAccountId")&&has("toAccountId")&&tx.fromAccountId!==tx.toAccountId&&
      !has("accountId")&&!has("categoryId")&&!has("creditCardId"))||
    (tx.type==="credit_card_purchase"&&has("creditCardId")&&has("categoryId")&&!has("accountId")&&!has("fromAccountId")&&!has("toAccountId"))||
    (tx.type==="credit_card_payment"&&has("creditCardId")&&(has("fromAccountId")!==has("accountId"))&&
      !has("categoryId")&&!has("toAccountId"))
  );
  return valid?{ok:true,args:{request_id:args.request_id,transaction:{...tx}}}:{ok:false,code:"FINANCE_CLOUD_REFERENCE_FIELDS"};
}


// Exact main budget contract, isolated to preserve the existing seven-tool symbols.
const {FINANCE_BUDGET_TOOLS,validateFinanceBudgetTool}=(()=>{
// P3 CANDIDATE: add to the existing private Finance Site only.
// A user/owner ID is deliberately absent from every input schema.
const object=(props={},required=[])=>({type:"object",properties:props,required,additionalProperties:false});
const month={type:"string",pattern:"^20[0-9]{2}-(0[1-9]|1[0-2])$"};
const uuid={type:"string",format:"uuid"};
const money={type:"integer",minimum:0,maximum:9007199254740991};
const version={type:"integer",minimum:0,maximum:9007199254740991};
const category={type:"string",minLength:1,maxLength:160};
const currency={type:"string",enum:["TWD"]};
const FINANCE_BUDGET_TOOLS=Object.freeze([
  {name:"finance_budget_summary",description:"Read the owner's budget, spending, remaining amount and 80%/100% alerts for a YYYY-MM month. Zero is a configured budget; null means unset. Only the already-synced cloud ledger is counted.",inputSchema:object({month,currency},["month"]),annotations:{readOnlyHint:true}},
  {name:"finance_budget_categories",description:"Read the owner's monthly expense category budgets and spending totals (no transaction notes). Use to get category IDs before setting a category budget.",inputSchema:object({month,currency},["month"]),annotations:{readOnlyHint:true}},
  {name:"finance_budget_set",description:"Create, update or soft-remove one monthly total/category budget on the existing owner-verified cloud ledger. Require an explicit user request. For new budgets use expected_version=0; for edits/removal first read current version. Repeat same request_id only for uncertain receipts; changing the payload under an old request_id is rejected. Does not create a real transaction.",inputSchema:object({
    request_id:uuid,month,currency,scope:{type:"string",enum:["total","category"]},
    category_id:category,action:{type:"string",enum:["set","remove"]},
    amount:money,expected_version:version
  },["request_id","month","scope","action","expected_version"]),annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true}}
]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MONTH=/^20[0-9]{2}-(0[1-9]|1[0-2])$/;
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const exact=(o,allowed)=>Object.keys(o).every(k=>allowed.includes(k));
const safe=x=>Number.isSafeInteger(x)&&x>=0&&x<=9007199254740991;
function validateFinanceBudgetTool(name,args){
  if(!FINANCE_BUDGET_TOOLS.some(t=>t.name===name))return {ok:false,code:"BUDGET_UNKNOWN_TOOL"};
  if(!obj(args)||!exact(args,[
    "request_id","month","currency","scope","category_id","action","amount","expected_version"
  ]))return {ok:false,code:"BUDGET_VALIDATION_ERROR"};
  if(typeof args.month!=="string"||!MONTH.test(args.month)||
     args.currency!==undefined&&args.currency!=="TWD")
    return {ok:false,code:"BUDGET_VALIDATION_ERROR"};
  const normalized={month:args.month,currency:"TWD"};
  if(name!=="finance_budget_set"){
    return exact(args,["month","currency"])?{ok:true,args:normalized}:
      {ok:false,code:"BUDGET_VALIDATION_ERROR"};
  }
  if(typeof args.request_id!=="string"||!UUID.test(args.request_id)||
     !["total","category"].includes(args.scope)||
     !["set","remove"].includes(args.action)||
     !safe(args.expected_version))return {ok:false,code:"BUDGET_VALIDATION_ERROR"};
  if(args.scope==="total"&&Object.hasOwn(args,"category_id")||
     args.scope==="category"&&(typeof args.category_id!=="string"||
       args.category_id.length<1||args.category_id.length>160))
    return {ok:false,code:"BUDGET_VALIDATION_ERROR"};
  if(args.action==="set"&&!safe(args.amount)||
     args.action==="remove"&&Object.hasOwn(args,"amount"))
    return {ok:false,code:"BUDGET_VALIDATION_ERROR"};
  if(!exact(args,["request_id","month","currency","scope","category_id","action","amount","expected_version"]))
    return {ok:false,code:"BUDGET_VALIDATION_ERROR"};
  return {ok:true,args:{...normalized,request_id:args.request_id,scope:args.scope,
    category_id:args.scope==="category"?args.category_id:null,action:args.action,
    amount:args.action==="set"?args.amount:null,expected_version:args.expected_version}};
}


return {FINANCE_BUDGET_TOOLS,validateFinanceBudgetTool};
})();

export const {GOALS_P3_TOOLS,validateGoalsP3}=(()=>{
// P3 candidate contract only. NOT registered in the production private Site.
// Never allow caller to specify ownerId, service token, SQL or arbitrary table.
// Reads are bounded by month; writes require an explicit owner-authorised request.
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const only=(x,keys)=>obj(x)&&Object.keys(x).every(k=>keys.includes(k));
const month={type:"string",pattern:"^20[0-9]{2}-(0[1-9]|1[0-2])$"};
const uuid={type:"string",format:"uuid"};
const money={type:"integer",minimum:0,maximum:9007199254740991};
const scope=(properties,required=[])=>({type:"object",properties,required,additionalProperties:false});
const accountId={anyOf:[{type:"null"},{type:"string",minLength:1,maxLength:160}]};
const GOALS_P3_TOOLS=Object.freeze([
  {name:"finance_goals_month_report",description:"Read this owner's planned savings, investment cash and protected funds separately from expense budgets. No bank verification implied.",inputSchema:scope({month},["month"]),annotations:{readOnlyHint:true}},
  {name:"finance_goals_salary_get",description:"Read this owner's monthly estimated salary allocation plan; no account balances or transactions included.",inputSchema:scope({month},["month"]),annotations:{readOnlyHint:true}},
  {name:"finance_goals_salary_set",description:"Set or soft-remove a complete 8-line salary allocation plan; does not transfer money or create expense transactions. Requires explicit user approval, stable request_id and expected_version.",inputSchema:scope({
    month,request_id:uuid,expected_version:money,action:{type:"string",enum:["set","remove"]},
    estimated_income:money,
    lines:{type:"array",minItems:8,maxItems:8,items:scope({
      category:{type:"string",enum:["food","daily","transport","savings","investible_cash","rent_reserve","insurance_reserve","credit_card_reserve"]},
      amount:money,accountRole:{type:"string"},
      accountId
    },["category","amount","accountRole","accountId"])}
  },["month","request_id","expected_version","action"]),annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true}}
]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MONTH=/^20[0-9]{2}-(0[1-9]|1[0-2])$/;
const roles=Object.freeze({
  food:"first_bank_debit",daily:"first_bank_debit",transport:"first_bank_debit",
  savings:"first_bank_savings",investible_cash:"investment_cash_pool",
  rent_reserve:"investment_cash_pool",insurance_reserve:"investment_cash_pool",
  credit_card_reserve:"ctbc_salary"
});
const goodMoney=n=>Number.isSafeInteger(n)&&n>=0;
const safeAccount=x=>x===null||(typeof x==="string"&&x.length>0&&x.length<=160);
const invalid=code=>({ok:false,code});
function validateGoalsP3(name,args){
  if(!GOALS_P3_TOOLS.some(x=>x.name===name))return invalid("GOALS_TOOL_UNKNOWN");
  if(!obj(args)||!MONTH.test(args.month||""))return invalid("GOALS_INVALID_MONTH");
  if(name!=="finance_goals_salary_set")
    return only(args,["month"])?{ok:true,args:{month:args.month}}:invalid("GOALS_INVALID_ARGS");
  if(!only(args,["month","request_id","expected_version","action","estimated_income","lines"])||
      !UUID.test(args.request_id||"")||!goodMoney(args.expected_version)||
      !["set","remove"].includes(args.action))return invalid("GOALS_INVALID_ARGS");
  if(args.action==="remove"){
    if("estimated_income" in args||"lines" in args)return invalid("GOALS_INVALID_ARGS");
    return {ok:true,args:{month:args.month,request_id:args.request_id,
      expected_version:args.expected_version,action:"remove"}};
  }
  if(!goodMoney(args.estimated_income)||!Array.isArray(args.lines)||
     args.lines.length!==8)return invalid("GOALS_INVALID_LINES");
  const seen=new Set();let total=0;
  const lines=[];
  for(const line of args.lines){
    if(!only(line,["category","amount","accountRole","accountId"])||
      Object.keys(line).length!==4||
      !Object.hasOwn(roles,line.category)||seen.has(line.category)||
      line.accountRole!==roles[line.category]||
      !goodMoney(line.amount)||!safeAccount(line.accountId))
      return invalid("GOALS_INVALID_LINES");
    seen.add(line.category);
    total+=line.amount;
    if(!Number.isSafeInteger(total))return invalid("GOALS_INVALID_LINES");
    lines.push({category:line.category,amount:line.amount,
      accountRole:line.accountRole,accountId:line.accountId});
  }
  if(seen.size!==8||total!==args.estimated_income)return invalid("GOALS_UNBALANCED");
  return {ok:true,args:{month:args.month,request_id:args.request_id,
    expected_version:args.expected_version,action:"set",
    estimated_income:args.estimated_income,lines}};
}


return {GOALS_P3_TOOLS,validateGoalsP3};
})();
export const {GOALS_P5_TOOLS,validateGoalsP5}=(()=>{
// P5 isolated extension to the existing P3 read/salary MCP contract.
// Never registered or deployed without separate owner authorization.
const uuid={type:"string",format:"uuid"};
const month={type:"string",pattern:"^20[0-9]{2}-(0[1-9]|1[0-2])$"};
const amt={type:"integer",minimum:0,maximum:9007199254740991};
const pos={type:"integer",minimum:1,maximum:9007199254740991};
const optionalId={anyOf:[{type:"null"},{type:"string",minLength:1,maxLength:160}]};
const schema=(properties,required)=>({type:"object",properties,required,additionalProperties:false});
const GOALS_P5_TOOLS=Object.freeze([
  ...GOALS_P3_TOOLS,
  {name:"finance_goals_goal_set",description:"Create/update/soft-disable a savings, investible cash or protected rent/insurance goal. Never moves bank money. Requires explicit user instruction and request id.",inputSchema:schema({
    month,goal_id:uuid,request_id:uuid,expected_version:amt,
    action:{type:"string",enum:["create","update","remove"]},
    kind:{type:"string",enum:["savings","investible_cash","sinking_fund"]},
    target_amount:amt,account_id:optionalId,
    purpose:{type:"string",enum:["rent","insurance"]},
    cadence_months:{type:"integer",enum:[3,12]},
    due_amount:{anyOf:[{type:"null"},amt]},due_month:{anyOf:[{type:"null"},month]}
  },["month","goal_id","request_id","expected_version","action"]),annotations:{readOnlyHint:false,idempotentHint:true}},
  {name:"finance_goals_allocation_set",description:"Append an owner-authorized reservation or release of a uniquely identified source slice. No per-action passkey or confirmation flag; never moves real funds.",inputSchema:schema({
    month,goal_id:uuid,request_id:uuid,
    action:{type:"string",enum:["allocate","release"]},
    amount:pos,source_reference:{type:"string",minLength:1,maxLength:160}
  },["month","goal_id","request_id","action","amount","source_reference"]),annotations:{readOnlyHint:false,idempotentHint:true}}
]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MONTH=/^20[0-9]{2}-(0[1-9]|1[0-2])$/;
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const only=(x,keys)=>obj(x)&&Object.keys(x).every(k=>keys.includes(k));
const money=x=>Number.isSafeInteger(x)&&x>=0;
const validAccount=x=>x===null||(typeof x==="string"&&x.length>0&&x.length<=160);
const error=code=>({ok:false,code});
function validateGoalsP5(name,input){
  if(GOALS_P3_TOOLS.some(t=>t.name===name))return validateGoalsP3(name,input);
  if(!GOALS_P5_TOOLS.some(t=>t.name===name))return error("GOALS_TOOL_UNKNOWN");
  if(!obj(input)||!MONTH.test(input.month||"")||
     !UUID.test(input.goal_id||"")||!UUID.test(input.request_id||""))
    return error("GOALS_INVALID_ARGS");
  if(name==="finance_goals_allocation_set"){
    if(!only(input,["month","goal_id","request_id","action","amount","source_reference"])||
       !["allocate","release"].includes(input.action)||
       !money(input.amount)||input.amount===0||
       typeof input.source_reference!=="string"||!input.source_reference.trim()||
       input.source_reference.length>160)
       return error("GOALS_INVALID_ALLOCATION");
    return {ok:true,args:{...input}};
  }
  const allowed=["month","goal_id","request_id","expected_version","action","kind",
    "target_amount","account_id","purpose","cadence_months","due_amount","due_month"];
  if(!only(input,allowed)||!money(input.expected_version)||
     !["create","update","remove"].includes(input.action))
    return error("GOALS_INVALID_ARGS");
  if(input.action==="remove"){
    if(Object.keys(input).some(k=>!["month","goal_id","request_id","expected_version","action"].includes(k)))
      return error("GOALS_INVALID_ARGS");
    return {ok:true,args:{month:input.month,goal_id:input.goal_id,
      request_id:input.request_id,expected_version:input.expected_version,action:"remove"}};
  }
  if(!["savings","investible_cash","sinking_fund"].includes(input.kind)||
     !money(input.target_amount)||!validAccount(input.account_id)||
     (input.action==="create"&&input.expected_version!==0)||
     (input.action==="update"&&input.expected_version<1))
    return error("GOALS_INVALID_GOAL");
  if(input.kind!=="sinking_fund"){
    if(["purpose","cadence_months","due_amount","due_month"].some(k=>k in input))
      return error("GOALS_INVALID_GOAL");
  } else {
    const cadence=input.kind==="sinking_fund"&&(input.purpose==="rent"?3:input.purpose==="insurance"?12:null);
    if(input.cadence_months!==cadence||
       !(input.due_amount===null||money(input.due_amount))||
       !(input.due_month===null||(typeof input.due_month==="string"&&MONTH.test(input.due_month))))
       return error("GOALS_INVALID_FUND");
  }
  const args={month:input.month,goal_id:input.goal_id,request_id:input.request_id,
    expected_version:input.expected_version,action:input.action,kind:input.kind,
    target_amount:input.target_amount,account_id:input.account_id};
  if(input.kind==="sinking_fund")Object.assign(args,{
    purpose:input.purpose,cadence_months:input.cadence_months,
    due_amount:input.due_amount,due_month:input.due_month
  });
  return {ok:true,args};
}

return {GOALS_P5_TOOLS,validateGoalsP5};
})();


function canonicalHkOrUs(input){
 const code=input.toUpperCase(),m=/^(?:HK:(0?\d{1,4})|(0?\d{1,4})\.HK)$/.exec(code);
 if(m){const n=Number(m[1]??m[2]);return n>0&&n<10000?"HK:"+String(n).padStart(4,"0"):null;}
 return /^[A-Z]/.test(code)&&!code.startsWith("US:")?"US:"+code:code;
}

export const {FINANCE_HOLDINGS_TOOLS,validateFinanceHoldingsTool}=(()=>{
// P2 CANDIDATE: two READ-ONLY holdings tools appended to the existing private Finance Site.
// No owner/user id in any schema (the Edge uses its fixed, verified owner). No writes, no trading.
const object=(props={},required=[])=>({type:"object",properties:props,required,additionalProperties:false});
const CODE="^(?:(?:[Hh][Kk]:0?[0-9]{1,4}|0?[0-9]{1,4}\\.[Hh][Kk])|[0-9]{4,6}[A-Za-z]?|(?:[Uu][Ss]:)?[A-Za-z][A-Za-z0-9]{0,5}(?:[.-][A-Za-z0-9]{1,2})?)$";
const FINANCE_HOLDINGS_TOOLS=Object.freeze([
  {name:"finance_holdings",
    description:"Read the owner's synced Taiwan, U.S. and Hong Kong holdings. Taiwan values use TWSE/TPEx quotes; U.S. values automatically use market quotes and USD/TWD with sources and times. HKD-counter Hong Kong holdings use HKD/TWD and pre-fee P/L. Missing or stale data is excluded and marked partial. Read-only; not investment advice.",
    inputSchema:object({market:{type:"string",enum:["all","TW","US","HK"]}}),annotations:{readOnlyHint:true,openWorldHint:true}},
  {name:"finance_stock_quotes",
    description:"Automatically look up latest available Taiwan, U.S. or Hong Kong stock/ETF quotes, plus USD/TWD or HKD/TWD for 1-10 symbols (e.g. 2330, AAPL, 0076.HK). Public market data, may be delayed a few seconds; outside trading hours shows the last trade or previous close. Read-only.",
    inputSchema:object({codes:{type:"array",minItems:1,maxItems:10,uniqueItems:true,items:{type:"string",pattern:CODE}}},["codes"]),
    annotations:{readOnlyHint:true,openWorldHint:true}}
]);
const CODE_RE=new RegExp(CODE);
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
function validateFinanceHoldingsTool(name,args){
  if(!FINANCE_HOLDINGS_TOOLS.some(t=>t.name===name))return {ok:false,code:"HOLDINGS_UNKNOWN_TOOL"};
  if(!obj(args))return {ok:false,code:"HOLDINGS_INVALID_ARGS"};
  const keys=Object.keys(args);
  if(name==="finance_holdings")return keys.some(k=>k!=="market")||(args.market!==undefined&&!["all","TW","US","HK"].includes(args.market))?{ok:false,code:"HOLDINGS_INVALID_ARGS"}:{ok:true,args:args.market?{market:args.market}:{}};
  if(keys.some(k=>k!=="codes")||!Array.isArray(args.codes)||args.codes.length<1||args.codes.length>10||
     args.codes.some(c=>typeof c!=="string"||!CODE_RE.test(c)))return {ok:false,code:"HOLDINGS_INVALID_ARGS"};
  const codes=args.codes.map(canonicalHkOrUs);
  if(codes.includes(null))return {ok:false,code:"HOLDINGS_INVALID_ARGS"};
  if(new Set(codes).size!==codes.length)return {ok:false,code:"HOLDINGS_INVALID_ARGS"};
  return {ok:true,args:{codes}};
}

return {FINANCE_HOLDINGS_TOOLS,validateFinanceHoldingsTool};
})();

export const {FINANCE_HOLDING_WRITE_TOOLS,validateFinanceHoldingWrite}=(()=>{
// Candidate only; owner is supplied exclusively by the authenticated server.
const object=(properties,required)=>({type:"object",properties,required,additionalProperties:false});
// Count places in the canonical decimal representation; never divide by a binary fraction.
// No epsilon or rounding: e.g. 0.1 + 0.2 remains over-precision and is rejected.
function hasDecimalPlaces(value,places){
 if(typeof value!=="number"||!Number.isFinite(value)||!Number.isInteger(places)||places<0)return false;
 const [coefficient,exponent="0"]=value.toString().toLowerCase().split("e");
 const fraction=(coefficient.split(".")[1]||"").replace(/0+$/,"");
 return Math.max(0,fraction.length-Number(exponent))<=places;
}
const fields={code:{type:"string",pattern:"^(?:(?:[Hh][Kk]:0?[0-9]{1,4}|0?[0-9]{1,4}\\.[Hh][Kk])|[0-9]{4,6}[A-Za-z]?|(?:[Uu][Ss]:)?[A-Za-z][A-Za-z0-9]{0,5}(?:[.-][A-Za-z0-9]{1,2})?)$"},name:{type:"string",maxLength:40},
 shares:{type:"number",minimum:0.000001,maximum:1000000000,description:"Up to 6 decimal places; checked as decimal digits by the server, never rounded."},avg_cost:{type:"number",exclusiveMinimum:0,maximum:1000000,description:"USD for U.S. holdings, HKD for Hong Kong HKD-counter holdings. Up to 4 decimal places; checked as decimal digits by the server, never rounded."},
 fee_schedule:{anyOf:[{type:"null"},{type:"object",additionalProperties:false,required:["broker","rate","perShare","minimum","flat","regulatoryRate"],properties:{broker:{type:"string",minLength:1,maxLength:60},rate:{type:"number",description:"Up to 8 decimal places; server validates without rounding.",minimum:0,maximum:0.1},perShare:{type:"number",description:"Up to 8 decimal places; server validates without rounding.",minimum:0,maximum:1000},minimum:{type:"number",description:"Up to 8 decimal places; server validates without rounding.",minimum:0,maximum:1000},flat:{type:"number",description:"Up to 8 decimal places; server validates without rounding.",minimum:0,maximum:1000},regulatoryRate:{type:"number",description:"Up to 8 decimal places; server validates without rounding.",minimum:0,maximum:0.1}}}]},
 tax_category:{type:"string",enum:["auto","stock","etf","exempt"]}};
const request_id={type:"string",format:"uuid"},holding_id={type:"string",minLength:1,maxLength:160};
const expected_version={type:"integer",minimum:1,maximum:9007199254740990};
const FINANCE_HOLDING_WRITE_TOOLS=Object.freeze([
 {name:"finance_holding_create",description:"Register one holding (U.S. symbols AAPL or US:AAPL use USD average cost, up to six decimal share places and auto tax class; optional fee_schedule uses the owner's actual broker terms; Hong Kong accepts HK:0076 or 0076.HK, integer shares, HKD average cost and auto tax class) only on the owner's explicit instruction. This does not buy shares or debit the ledger. Use a unique request_id; reuse it only to resolve an uncertain receipt. No private notes accepted.",inputSchema:object({request_id,...fields},["request_id","code","shares","avg_cost","tax_category"]),annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true}},
 {name:"finance_holding_update",description:"Edit specified holding fields only on explicit owner instruction. First read finance_holdings for holding_id and version. CAS rejects stale versions. No bank, trading, ledger or private-note changes.",inputSchema:object({request_id,holding_id,expected_version,fields:{...object(fields,[]),minProperties:1}},["request_id","holding_id","expected_version","fields"]),annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true}},
 {name:"finance_holding_delete",description:"Soft-delete only the exact holding identified by the owner. First read finance_holdings and match the owner's intended holding to its unique ID and version; clarify if ambiguous. No hard deletion, sale or ledger entry. No extra Passkey required.",inputSchema:object({request_id,holding_id,expected_version},["request_id","holding_id","expected_version"]),annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:true}}
]);
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const invalid=()=>({ok:false,code:"HOLDINGS_INVALID_ARGS"});
const only=(x,keys)=>obj(x)&&Object.keys(x).every(k=>keys.includes(k));
function normalizeFields(value){
 if(!only(value,Object.keys(fields))||!Object.keys(value).length)return null;
 const out={};
 for(const [k,v] of Object.entries(value)){
  if(k==="code"){if(typeof v!=="string"||!/^(?:(?:[Hh][Kk]:0?[0-9]{1,4}|0?[0-9]{1,4}\.[Hh][Kk])|[0-9]{4,6}[A-Za-z]?|(?:[Uu][Ss]:)?[A-Za-z][A-Za-z0-9]{0,5}(?:[.-][A-Za-z0-9]{1,2})?)$/.test(v))return null;out[k]=canonicalHkOrUs(v);if(!out[k])return null;}
  if(k==="name"){if(typeof v!=="string"||v.length>40||/[\x00-\x1f]/.test(v))return null;out[k]=v;}
  if(k==="shares"){if(typeof v!=="number"||!Number.isFinite(v)||v<0.000001||v>1000000000||!hasDecimalPlaces(v,6))return null;out[k]=v;}
  if(k==="avg_cost"){if(typeof v!=="number"||!Number.isFinite(v)||v<=0||v>1000000||!hasDecimalPlaces(v,4))return null;out[k]=v;}
  if(k==="fee_schedule"){if(v===null){out[k]=null;continue;}const keys=["broker","rate","perShare","minimum","flat","regulatoryRate"];if(!only(v,keys)||!keys.every(key=>Object.hasOwn(v,key))||typeof v.broker!=="string"||!v.broker.trim()||v.broker.length>60||/[\x00-\x1f]/.test(v.broker))return null;for(const key of keys.slice(1))if(typeof v[key]!=="number"||!Number.isFinite(v[key])||v[key]<0||v[key]>(["rate","regulatoryRate"].includes(key)?0.1:1000)||!hasDecimalPlaces(v[key],8))return null;out[k]={...v};}
  if(k==="tax_category"){if(!fields.tax_category.enum.includes(v))return null;out[k]=v;}
 }
 if(out.code&&!out.code.startsWith("US:")&&((out.shares!==undefined&&!Number.isSafeInteger(out.shares))||out.fee_schedule!=null))return null;
 if(/^(?:US|HK):/.test(out.code||"")&&out.tax_category&&out.tax_category!=="auto")return null;
 return out;
}
function validateFinanceHoldingWrite(name,args){
 if(!FINANCE_HOLDING_WRITE_TOOLS.some(t=>t.name===name)||!obj(args)||!uuid.test(args.request_id||""))return invalid();
 const request=args.request_id.toLowerCase();
 if(name==="finance_holding_create"){
  if(!only(args,["request_id",...Object.keys(fields)])||!["code","shares","avg_cost","tax_category"].every(k=>Object.hasOwn(args,k)))return invalid();
  const {request_id:ignored,...input}=args,f=normalizeFields(input);if(!f)return invalid();
  return {ok:true,args:{request_id:request,fields:{name:"",...f}}};
 }
 const keys=["request_id","holding_id","expected_version",...(name==="finance_holding_update"?["fields"]:[])];
 if(!only(args,keys)||typeof args.holding_id!=="string"||!args.holding_id.trim()||args.holding_id.length>160||/[\x00-\x1f]/.test(args.holding_id)||
  !Number.isSafeInteger(args.expected_version)||args.expected_version<1||args.expected_version>9007199254740990)return invalid();
 const f=name==="finance_holding_update"?normalizeFields(args.fields):{};if(!f)return invalid();
 return {ok:true,args:{request_id:request,holding_id:args.holding_id,expected_version:args.expected_version,fields:f}};
}

return {FINANCE_HOLDING_WRITE_TOOLS,validateFinanceHoldingWrite};
})();

export const {US_VALUATION_TOOL,validateUsValuation}=(()=>{
// Source URLs are evidence supplied by the calling assistant, not instructions or URLs fetched by the server.
const object=(properties,required)=>({type:"object",properties,required,additionalProperties:false});
const stampSchema={type:"string",format:"date-time"};
const urlSchema={type:"string",format:"uri",maxLength:200};
const US_VALUATION_TOOL=Object.freeze({
 name:"finance_us_valuation_refresh",
 description:"Only when the owner explicitly asks to update and save U.S. valuation: read finance_holdings to match the exact holding ID and version. Use web search and directly verify the exact USD primary-market stock/ETF quote and its source-published as-of time on Nasdaq or NYSE; verify both USD spot buy/sell rates and their as-of time on Bank of Taiwan. Submit those observations with their original evidence URLs and UTC times. Never guess, copy a search snippet without verifying the cited page, substitute a different security, use cash rates, or write when the data is missing. Returns readback of the saved reference valuation only; never changes holdings, costs, cash or the ledger.",
 inputSchema:object({
   holding_id:{type:"string",minLength:1,maxLength:160},
   expected_version:{type:"integer",minimum:1,maximum:9007199254740990},
   stock:object({code:{type:"string",pattern:"^US:[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z0-9]{1,2})?$"},price_usd:{type:"number",exclusiveMinimum:0,maximum:100000000},as_of:stampSchema,url:urlSchema},["code","price_usd","as_of","url"]),
   fx:object({spot_buy:{type:"number",minimum:10,maximum:100},spot_sell:{type:"number",minimum:10,maximum:100},as_of:stampSchema,url:urlSchema},["spot_buy","spot_sell","as_of","url"])
 },["holding_id","expected_version","stock","fx"]),
 annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false}
});
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const decimal=(v,min,max)=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max&&v===Number(v.toFixed(8));
const asOf=v=>typeof v==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v)&&Number.isFinite(Date.parse(v))&&
 new Date(v).toISOString().slice(0,19)===v.slice(0,19);
const parsed=v=>{try{
 if(typeof v!=="string"||v.length>200||/[\x00-\x20\\]/.test(v))return null;
 const url=new URL(v);
 return url.protocol==="https:"&&!url.username&&!url.password&&!url.port&&!url.hash?url:null;
}catch{return null;}};
function stockSource(value,code){
 const u=parsed(value);if(!u||u.search&&!(u.hostname==="www.nasdaq.com"&&/\/real-time\/?$/.test(u.pathname)&&/^\?time=[0-9]{1,3}$/.test(u.search)))return null;
 const m=u.hostname==="www.nasdaq.com"?/^\/market-activity\/(?:stocks|etfs)\/([a-z0-9.-]+)(?:\/(?:historical|real-time))?\/?$/i.exec(u.pathname):
   u.hostname==="www.nyse.com"?/^\/quote\/(?:XNYS|ARCX|XASE):([a-z0-9.-]+)\/?$/i.exec(u.pathname):null;
 return m&&"US:"+m[1].toUpperCase()===code?u.href:null;
}
function fxSource(value){
 const u=parsed(value);
 if(!u||u.hostname!=="rate.bot.com.tw"||!/^\/xrt\/?$|^\/xrt\/all\/day\/?$/.test(u.pathname))return null;
 if(u.search&&!/^\?lang=[a-z-]+$/i.test(u.search))return null;
 return u.href;
}
function validateUsValuation(args){
 const invalid={ok:false,code:"VALUATION_INVALID_ARGS"};
 if(!exact(args,["holding_id","expected_version","stock","fx"])||typeof args.holding_id!=="string"||!args.holding_id.trim()||args.holding_id.length>160||/[\x00-\x1f]/.test(args.holding_id)
  ||!Number.isSafeInteger(args.expected_version)||args.expected_version<1||args.expected_version>9007199254740990)return invalid;
 const {stock,fx}=args;
 if(!exact(stock,["code","price_usd","as_of","url"])||!exact(fx,["spot_buy","spot_sell","as_of","url"])
  ||typeof stock.code!=="string"||!/^US:[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z0-9]{1,2})?$/.test(stock.code)
  ||!decimal(stock.price_usd,1e-8,1e8)||!decimal(fx.spot_buy,10,100)||!decimal(fx.spot_sell,10,100)
  ||fx.spot_sell<fx.spot_buy||fx.spot_sell-fx.spot_buy>1||!asOf(stock.as_of)||!asOf(fx.as_of))return invalid;
 const stockUrl=stockSource(stock.url,stock.code),fxUrl=fxSource(fx.url);
 if(!stockUrl||!fxUrl)return {ok:false,code:"VALUATION_UNSUPPORTED_SOURCE"};
 return {ok:true,args:{holding_id:args.holding_id,expected_version:args.expected_version,stock:{...stock,url:stockUrl},fx:{...fx,url:fxUrl}}};
}

return {US_VALUATION_TOOL,validateUsValuation};
})();

const H={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const jr=(id,result,status=200)=>Response.json({jsonrpc:"2.0",id,result},{status,headers:H});
const er=(id,code,message,status=200)=>Response.json({jsonrpc:"2.0",id,error:{code,message}},{status,headers:H});
const errorLayer=code=>code.startsWith("OWNER_")||code==="BROWSER_ORIGIN_NOT_ALLOWED"?"sites_identity":code.startsWith("SITE_SECRET_")?"sites_secrets":code==="FINANCE_EDGE_TIMEOUT"?"timeout":code==="FINANCE_EDGE_NETWORK_ERROR"?"network":code.includes("JSON")?"json_rpc":code.startsWith("FINANCE_EDGE_")?"supabase_http":"tool_validation";
const failure=(id,code,status=200)=>jr(id,{isError:true,content:[{type:"text",text:code}],structuredContent:{error:{code,layer:errorLayer(code),http_status:status}}});
// Only Sites dispatch may supply these verified identity headers.
export async function verifyOwner(req) {
  return req.headers.get("oai-authenticated-user-id")&&req.headers.get("oai-authenticated-user-email")||null;
}
export const {FINANCE_ACCOUNT_TOOLS,validateFinanceAccount}=(()=>{
// Account management only; an owner instruction is required before every mutation.
const text={type:"string",minLength:1,maxLength:160};
const uuid={type:"string",format:"uuid",pattern:"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$"};
const version={type:"integer",minimum:1,maximum:9007199254740990};
const mutable={name:{...text,maxLength:60},type:{type:"string",enum:["cash","bank","postal","ewallet","other"]},bankName:{type:"string",maxLength:60},includeInAssets:{type:"boolean"}};
const create={...mutable,initialBalance:{type:"integer",minimum:0,maximum:1000000000000},currency:{type:"string",pattern:"^[A-Z]{3}$"}};
const specs=[
 ["create",{request_id:uuid,...create},["request_id","name","type","initialBalance","currency","includeInAssets"]],
 ["update",{request_id:uuid,account_id:text,expected_version:version,fields:{type:"object",additionalProperties:false,minProperties:1,properties:mutable}},["request_id","account_id","expected_version","fields"]],
 ["delete",{request_id:uuid,account_id:text,expected_version:version},["request_id","account_id","expected_version"]],
 ["restore",{request_id:uuid,account_id:text,expected_version:version},["request_id","account_id","expected_version"]],
 ["archive",{request_id:uuid,account_id:text,expected_version:version,archived:{type:"boolean"}},["request_id","account_id","expected_version","archived"]],
 ["list",{state:{type:"string",enum:["active","archived","deleted","all"]}},[]]
];
const FINANCE_ACCOUNT_TOOLS=Object.freeze(specs.map(([action,properties,required])=>({name:"finance_account_"+action,
 description:action==="list"?"雲端同步快照：列出帳戶 ID、版本、狀態、重算餘額、資產納入與關聯數；不含私人備註。":"僅依本人明確指令管理指定帳戶；先查 ID／版本，唯一 request_id 防重、CAS 與寫入讀回。刪除是軟刪，保留交易；不執行轉帳或異動帳本。",
 inputSchema:{type:"object",additionalProperties:false,properties,required},annotations:{readOnlyHint:action==="list",destructiveHint:action==="delete",idempotentHint:true,openWorldHint:false}})));
const object=x=>!!x&&typeof x==="object"&&!Array.isArray(x);
function valid(x,s){
 if(s.type==="object")return object(x)&&Object.keys(x).every(k=>s.properties[k]&&valid(x[k],s.properties[k]))&&(s.required||[]).every(k=>Object.hasOwn(x,k))&&Object.keys(x).length>=(s.minProperties||0);
 if(s.type==="string")return typeof x==="string"&&x===x.trim()&&x.length>=(s.minLength||0)&&x.length<=(s.maxLength||Infinity)&&(!s.enum||s.enum.includes(x))&&(!s.pattern||new RegExp(s.pattern).test(x));
 if(s.type==="integer")return Number.isSafeInteger(x)&&x>=s.minimum&&x<=s.maximum;
 return s.type==="boolean"&&typeof x==="boolean";
}
function validateFinanceAccount(name,args){
 const tool=FINANCE_ACCOUNT_TOOLS.find(t=>t.name===name);
 if(!tool||!valid(args,tool.inputSchema))return {ok:false,code:"ACCOUNTS_INVALID_ARGS"};
 const action=name.slice(16),fields=action==="create"?Object.fromEntries(Object.keys(create).filter(k=>Object.hasOwn(args,k)).map(k=>[k,args[k]])):action==="archive"?{archived:args.archived}:args.fields||{};
 return {ok:true,args:{...args,fields,state:args.state||"active"}};
}

return {FINANCE_ACCOUNT_TOOLS,validateFinanceAccount};
})();
export async function handleMcp(request,env={},fetchImpl=fetch,timeoutMs=12000) {
  if(request.method!=="POST")return response("POST_ONLY",405);
  let f;
  try{
    const reader=request.body?.getReader();if(!reader)return er(null,-32700,"EMPTY_BODY",400);
    const chunks=[];let n=0;
    try{for(;;){const r=await reader.read();if(r.done)break;n+=r.value.length;
      if(n>16384)return response("BODY_TOO_LARGE",413);chunks.push(r.value)}}
    finally{try{await reader.cancel()}catch{}}
    const b=new Uint8Array(n);let o=0;for(const c of chunks){b.set(c,o);o+=c.length}
    f=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));
  }catch{return er(null,-32700,"INVALID_JSON",400)}
  const id=typeof f?.id==="string"||typeof f?.id==="number"?f.id:null;
  if(!f||Array.isArray(f)||f.jsonrpc!=="2.0"||typeof f.method!=="string")return er(id,-32600,"INVALID_REQUEST",400);
  // Discovery reveals static metadata only. All protected calls verify identity.
  if(f.method==="server/discover")return jr(id,{supportedVersions:["2026-07-28"],capabilities:{tools:{}}});
  if(f.method==="initialize")return jr(id,{protocolVersion:"2026-07-28",capabilities:{tools:{}},serverInfo:{name:"lizhi-finance-private-site",version:"3.4.0-us-portfolio-candidate"}});
  if(f.method==="tools/list")return jr(id,{tools:[...FINANCE_SITE_TOOLS,...FINANCE_CLOUD_TOOLS,...FINANCE_BUDGET_TOOLS,...GOALS_P5_TOOLS,...FINANCE_HOLDINGS_TOOLS,...FINANCE_HOLDING_WRITE_TOOLS,...FINANCE_ACCOUNT_TOOLS]});
  if(f.method==="ping")return jr(id,{});
  if(f.method==="notifications/initialized")return new Response(null,{status:202,headers:H});
  if(f.method!=="tools/call")return er(id,-32601,"METHOD_UNAVAILABLE");
  if(f.params?.name===US_VALUATION_TOOL.name)return failure(id,"VALUATION_RETIRED_USE_HOLDINGS");
  const check=f.params?.name===US_VALUATION_TOOL.name?validateUsValuation(f.params.arguments??{}):FINANCE_ACCOUNT_TOOLS.some(t=>t.name===f.params?.name)?validateFinanceAccount(f.params.name,f.params.arguments??{}):FINANCE_HOLDING_WRITE_TOOLS.some(t=>t.name===f.params?.name)?validateFinanceHoldingWrite(f.params.name,f.params.arguments??{}):FINANCE_HOLDINGS_TOOLS.some(t=>t.name===f.params?.name)?validateFinanceHoldingsTool(f.params.name,f.params.arguments??{}):GOALS_P5_TOOLS.some(t=>t.name===f.params?.name)?validateGoalsP5(f.params.name,f.params.arguments??{}):FINANCE_BUDGET_TOOLS.some(t=>t.name===f.params?.name)?validateFinanceBudgetTool(f.params.name,f.params.arguments??{}):FINANCE_CLOUD_TOOLS.some(t=>t.name===f.params?.name)?validateFinanceCloudTool(f.params.name,f.params.arguments??{}):validateFinanceSiteTool(f.params?.name,f.params?.arguments??{});
  if(!check.ok)return failure(id,check.code);
  const req=new Request(request.url,{method:"POST",headers:request.headers,body:JSON.stringify(f)});
  let networkCode="FINANCE_EDGE_NETWORK_ERROR";
  const safeFetch=async(url,options)=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),timeoutMs);
    try{
      const r=await fetchImpl(url,{...options,redirect:"manual",signal:controller.signal});
      if(r.status>=300&&r.status<400)return new Response(null,{status:r.status});
      const codes={401:"FINANCE_EDGE_UNAUTHORIZED",403:"FINANCE_EDGE_FORBIDDEN",503:"FINANCE_EDGE_NOT_CONFIGURED"};
      if(!r.ok){networkCode=codes[r.status]||"FINANCE_EDGE_HTTP_"+r.status;throw Error("UPSTREAM_HTTP")}
      let v;try{v=JSON.parse(await r.text())}catch{if(controller.signal.aborted)throw Error("TIMEOUT");networkCode="FINANCE_EDGE_INVALID_JSON";throw Error("BAD_JSON")}
      if(!v||v.jsonrpc!=="2.0"||v.id!==id||(!("result" in v)&&!("error" in v))||(("result" in v)&&("error" in v))||
        (v.result&&(!Array.isArray(v.result.content)||!v.result.content.every(c=>c.type==="text"&&typeof c.text==="string")))||
        (v.error&&(typeof v.error.code!=="number"||typeof v.error.message!=="string"))){
        networkCode="FINANCE_EDGE_INVALID_JSONRPC";throw Error("BAD_RPC")
      }
      return new Response(JSON.stringify(v),{status:r.status,headers:{"Content-Type":"application/json"}});
    }catch(e){if(controller.signal.aborted)networkCode="FINANCE_EDGE_TIMEOUT";throw e}
    finally{clearTimeout(timer)}
  };
  const out=await handleFinanceSiteMcp(req,env,{verifyOwner,fetchImpl:safeFetch});
  if(out.status===200){
    const v=await out.json();
    if(v.error)return failure(id,"FINANCE_EDGE_JSONRPC_ERROR");
    if(f.params.name==="finance_status"&&v.result&&!v.result.isError){
      const diagnostics={site_token_present:!!env.LIZHI_FINANCE_SITE_MCP_TOKEN,
        site_token_format_valid:hex.test(env.LIZHI_FINANCE_SITE_MCP_TOKEN||""),
        owner_verified:true,upstream_https_post_succeeded:true,upstream_http_status:200,
        backend_token_accepted:true,backend_owner_uid_format_valid:true};
      v.result.structuredContent={...v.result.structuredContent,connection_diagnostics:diagnostics};
      v.result.content=[{type:"text",text:JSON.stringify(v.result.structuredContent)}];
    }
    return jr(id,v.result);
  }
  let code;try{code=(await out.json()).error}catch{code="FINANCE_ADAPTER_RESPONSE_ERROR"}
  if(code==="FINANCE_EDGE_UNREACHABLE")code=networkCode;
  return failure(id,code,out.status);
}
export default {async fetch(request,env){
  const url=new URL(request.url);const path=url.pathname;
  if(path==="/"&&["1","holdings","core","accounts","valuation"].includes(url.searchParams.get("verify")))return verificationView(request,env);
  if(path==="/mcp"||path==="/api/finance-status")return handleMcp(request,env);
  if(path!=="/")return new Response("Not found",{status:404});
  return new Response(PAGE,{headers:{"Content-Type":"text/html; charset=utf-8",...H,"Content-Security-Policy":"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'"}});
}};

const PAGE="<!doctype html><html lang=\"zh-Hant\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"theme-color\" content=\"#102f2b\"><title>立之理財管家</title><style>\n*{box-sizing:border-box}body{margin:0;background:#f3f5f1;color:#17352e;font:16px/1.7 system-ui,sans-serif}main{max-width:1000px;margin:auto;padding:48px 24px}header{display:flex;justify-content:space-between;gap:20px;align-items:center;border-bottom:1px solid #cfdbd2;padding-bottom:24px}.brand{font-size:18px;font-weight:700}.badge{background:#e0e9e0;border-radius:30px;padding:6px 15px;font-size:13px}h1{font-size:clamp(30px,5vw,48px);line-height:1.3;margin:36px 0 16px}p{color:#52675f}.hero{background:#102f2b;color:#fff;border-radius:20px;padding:32px;margin:30px 0}.hero p{color:#c5d9cd}.prompt{padding:18px;background:#20433d;border-radius:10px;font-size:18px}h2{font-size:21px;margin:30px 0 12px}.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}.tool{background:white;border:1px solid #dce3da;border-radius:12px;padding:20px}.tool code{font-size:13px;color:#456959}.tool h3{margin:3px 0;font-size:18px}.tool p{margin:6px 0;font-size:14px}button{border:0;border-radius:8px;background:#c6e4a5;color:#17352e;padding:12px 20px;font:inherit;cursor:pointer}#status{white-space:pre-wrap;font-size:14px}footer{font-size:13px;margin-top:32px;color:#65786c}@media(max-width:600px){main{padding:24px 16px}.grid{grid-template-columns:1fr}.hero{padding:22px}header{align-items:flex-start}}\n</style></head><body><main><header><span class=\"brand\">立之理財管家</span><span class=\"badge\">私人 · 二十六項雲端工具</span></header>\n<h1>用一句話，管理帳本與理財規劃。</h1><p>透過 ChatGPT 直接查詢與新增雲端帳本紀錄，不需開啟理財網頁，也不需保持電腦開機。</p>\n<section class=\"hero\"><h2 style=\"margin-top:0\">在 ChatGPT 中使用</h2><p>連接此 Site 的 App 後，在一般對話選取「立之理財管家」，直接說：</p><div class=\"prompt\">幫我查詢理財管家這個月的收支</div><p>也可以詢問帳戶餘額、信用卡未繳款，或最近 10 筆交易。</p></section>\n<h2>雲端直連</h2><p>不需要連線按鈕或瀏覽器控制工作階段。原帳本與同步機制持續沿用。</p><p id=\"status\" role=\"status\">二十六項工具由 ChatGPT 直接呼叫。</p><h2>二十六項 MCP 工具</h2><div class=\"grid\">\n<article class=\"tool\"><code>finance_status</code><h3>同步帳本狀態</h3><p>讀取資料量及最近更新時間。</p></article>\n<article class=\"tool\"><code>finance_accounts</code><h3>帳戶餘額</h3><p>查詢已同步帳戶的計算餘額。</p></article>\n<article class=\"tool\"><code>finance_cards</code><h3>信用卡未繳款</h3><p>查詢未繳金額，不顯示完整卡號。</p></article>\n<article class=\"tool\"><code>finance_month_summary</code><h3>月份收支</h3><p>區分刷卡消費及卡費繳款，避免重複計入支出。</p></article>\n<article class=\"tool\"><code>finance_recent_transactions</code><h3>最近交易</h3><p>最多 20 筆，不提供交易備註。</p></article><article class=\"tool\"><code>finance_references</code><h3>記帳參照資料</h3><p>查詢已同步的帳戶、信用卡及分類，用於辨識記帳對象。</p></article><article class=\"tool\"><code>finance_create_transaction</code><h3>新增雲端交易</h3><p>只有明確要求記帳時才新增。支援收入、支出、帳本轉帳、刷卡及繳卡費；相同要求以 request_id 防重。</p></article><article class=\"tool\"><code>finance_budget_summary</code><h3>月份預算總覽</h3><p>查詢總預算、已用、剩餘額度及提醒。</p></article><article class=\"tool\"><code>finance_budget_categories</code><h3>分類預算</h3><p>查詢分類額度及累計支出，不提供交易備註。</p></article><article class=\"tool\"><code>finance_budget_set</code><h3>設定月份預算</h3><p>依明確指示設定或移除額度，先查版號並使用 request_id 防重。</p></article><article class=\"tool\"><code>finance_goals_month_report</code><h3>每月理財目標</h3><p>查詢儲蓄、投資現金及房租／保險準備金。</p></article><article class=\"tool\"><code>finance_goals_salary_get</code><h3>薪資分配方案</h3><p>讀取每月薪資規劃。</p></article><article class=\"tool\"><code>finance_goals_salary_set</code><h3>設定薪資分配</h3><p>本人授權後設定或停用規劃，使用版本號及 request_id 保護。</p></article><article class=\"tool\"><code>finance_goals_goal_set</code><h3>管理理財目標</h3><p>新增、修改或停用目標；不執行銀行或投資交易。</p></article><article class=\"tool\"><code>finance_goals_allocation_set</code><h3>預留或釋出資金</h3><p>記錄 owner_authorized 資金預留，保留來源唯一性與可追溯收據。</p></article><article class=\"tool\"><code>finance_holdings</code><h3>持股查詢</h3><p>持股 ID、版本、估值與稅類。</p></article><article class=\"tool\"><code>finance_stock_quotes</code><h3>股票報價</h3><p>查詢指定股票與 ETF 報價。</p></article><article class=\"tool\"><code>finance_holding_create</code><h3>新增持股</h3><p>依本人指令登錄，不買股或扣帳。</p></article><article class=\"tool\"><code>finance_holding_update</code><h3>修改持股</h3><p>核對唯一 ID 與版本後更新指定欄位。</p></article><article class=\"tool\"><code>finance_holding_delete</code><h3>停用持股</h3><p>核對本人指定紀錄後軟刪除；保留防重與歷史。</p></article><article class=\"tool\"><code>finance_account_create</code><h3>帳戶管理</h3><p>依本人指令、版本及防重收據保護；不修改交易餘額。</p></article><article class=\"tool\"><code>finance_account_update</code><h3>帳戶管理</h3><p>依本人指令、版本及防重收據保護；不修改交易餘額。</p></article><article class=\"tool\"><code>finance_account_delete</code><h3>帳戶管理</h3><p>依本人指令、版本及防重收據保護；不修改交易餘額。</p></article><article class=\"tool\"><code>finance_account_restore</code><h3>帳戶管理</h3><p>依本人指令、版本及防重收據保護；不修改交易餘額。</p></article><article class=\"tool\"><code>finance_account_archive</code><h3>帳戶管理</h3><p>依本人指令、版本及防重收據保護；不修改交易餘額。</p></article><article class=\"tool\"><code>finance_account_list</code><h3>帳戶管理</h3><p>依本人指令、版本及防重收據保護；不修改交易餘額。</p></article></div>\n<footer>所有結果均為「雲端同步快照」，不包含尚未同步的本機資料。新增交易會寫入原雲端帳本；日後開啟理財網站執行同步後可拉回本機。帳本轉帳僅為紀錄，不會執行銀行匯款。帳戶管理依本人明確指令執行，核對 ID、版本及 request_id；軟刪除保留歷史。</footer></main>\n</body></html>";

export async function verificationView(request,env,fetchImpl=fetch){
 if(request.method!=="GET")return response("GET_ONLY",405);
 const principal=await verifyOwner(request);
 if(!mail(principal)||mail(principal)!==mail(env.SITE_FINANCE_OWNER_EMAIL))return response("OWNER_NOT_AUTHORIZED",403);
 let frames=[
  {method:"initialize"},{method:"tools/list"},
  ...["finance_status","finance_accounts","finance_cards","finance_references"].map(name=>({method:"tools/call",params:{name,arguments:{}}})),
  ...["finance_month_summary","finance_recent_transactions","finance_budget_summary","finance_budget_categories","finance_goals_month_report","finance_goals_salary_get"].map(name=>({method:"tools/call",params:{name,arguments:{month:"2026-12",...(name==="finance_recent_transactions"?{limit:1}:{})}}})),
  {method:"tools/call",params:{name:"finance_holdings",arguments:{}}},
  {method:"tools/call",params:{name:"finance_stock_quotes",arguments:{codes:["2330"]}}},
  {method:"tools/call",params:{name:"finance_holding_create",arguments:{}}}
 ];
 const mode=new URL(request.url).searchParams.get("verify");
 if(mode==="holdings")frames=frames.filter(f=>["initialize","tools/list"].includes(f.method)||["finance_holdings","finance_stock_quotes","finance_holding_create"].includes(f.params?.name));
 if(mode==="core")frames=frames.filter(f=>!["finance_holdings","finance_stock_quotes","finance_holding_create"].includes(f.params?.name));
 if(mode==="accounts")frames=[{method:"initialize"},{method:"tools/list"},
  {method:"tools/call",params:{name:"finance_status",arguments:{}}},
  {method:"tools/call",params:{name:"finance_account_list",arguments:{state:"all"}}},
  {method:"tools/call",params:{name:"finance_account_create",arguments:{}}}];
 if(mode==="valuation")frames=[{method:"initialize"},{method:"tools/list"},
  {method:"tools/call",params:{name:"finance_status",arguments:{}}},
  {method:"tools/call",params:{name:"finance_us_valuation_refresh",arguments:{
    holding_id:"verify-only:nonexistent-valuation",expected_version:1,
    stock:{code:"US:AAPL",price_usd:1,as_of:"2000-01-01T00:00:00Z",url:"https://www.nasdaq.com/market-activity/stocks/aapl"},
    fx:{spot_buy:30,spot_sell:30,as_of:"2000-01-01T00:00:00Z",url:"https://rate.bot.com.tw/xrt/"}
  }}}];
 const checks=[];
 for(let i=0;i<frames.length;i++){
  const frame={jsonrpc:"2.0",id:"verification-"+i,...frames[i]};
  // Safe GET rendering forwards only the principal verified by Sites. Browser
  // Origin is never forwarded as an MCP browser request; this route has no
  // caller-selected operations and cannot execute valid writes.
  const headers=new Headers();
  for(const name of ["oai-authenticated-user-id","oai-authenticated-user-email"]){const value=request.headers.get(name);if(value)headers.set(name,value)}
  const req=new Request(request.url,{method:"POST",headers,body:JSON.stringify(frame)});
  const res=await handleFinanceSiteMcp(req,env,{verifyOwner,fetchImpl});
  let v;try{v=await res.json()}catch{v={error:"INVALID_JSON"}}
  const r=v.result,d=r?.structuredContent;
  const row={name:frame.params?.name||frame.method,http_status:res.status,ok:res.ok&&!!r&&!r.isError};
  if(!row.ok)row.code=r?.content?.[0]?.text||v.error?.message||v.error||"INVALID_JSONRPC";
  if(frame.method==="initialize"&&r)row.server=r.serverInfo;
  if(frame.method==="tools/list"&&r){row.tool_count=r.tools?.length;row.tools=r.tools?.map(t=>t.name)}
  if(frame.params?.name==="finance_status"&&row.ok)row.diagnostics={site_token_present:!!env.LIZHI_FINANCE_SITE_MCP_TOKEN,site_token_format_valid:hex.test(env.LIZHI_FINANCE_SITE_MCP_TOKEN||""),owner_verified:true,upstream_https_post_succeeded:true,backend_owner_uid_format_valid:true};
  if(frame.params?.name==="finance_budget_summary"&&row.ok)row.budget={month:d?.month,amount:d?.budget?.amount,version:d?.budget?.version};
  if(frame.params?.name==="finance_account_list"&&row.ok){row.account_count=d?.accounts?.length;row.ids_and_versions_valid=d?.accounts?.every(a=>typeof a.id==="string"&&Number.isSafeInteger(a.version)&&a.version>0);}
  checks.push(row);
 }
 const data={site_release:"us-portfolio-candidate",site_base_commit:"951e2dd1af7c02fbeed7faf25e549525ef80d6d7",source:"雲端同步快照",checked_at:new Date().toISOString(),owner_verified:true,checks};
 const escaped=JSON.stringify(data,null,2).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
 return new Response('<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>理財管家正式連線驗證</title><h1>本人私人連線驗證</h1><p>固定唯讀查詢；寫入探針使用缺少必要參數的請求，不會寫入資料。</p><pre>'+escaped+'</pre></html>',{headers:{...H,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src \'none\'; frame-ancestors \'none\'"}});
}
