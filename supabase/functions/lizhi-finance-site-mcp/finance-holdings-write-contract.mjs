// Candidate only; owner is supplied exclusively by the authenticated server.
const object=(properties,required)=>({type:"object",properties,required,additionalProperties:false});
const fields={code:{type:"string",pattern:"^(?:[0-9]{4,6}[A-Za-z]?|[Uu][Ss]:[A-Za-z][A-Za-z0-9]{0,5}(?:[.-][A-Za-z0-9]{1,2})?)$"},name:{type:"string",maxLength:40},
 shares:{type:"integer",minimum:1,maximum:1000000000},avg_cost:{type:"number",exclusiveMinimum:0,maximum:1000000,multipleOf:0.0001},
 tax_category:{type:"string",enum:["auto","stock","etf","exempt"]}};
const request_id={type:"string",format:"uuid"},holding_id={type:"string",minLength:1,maxLength:160};
const expected_version={type:"integer",minimum:1,maximum:9007199254740990};
export const FINANCE_HOLDING_WRITE_TOOLS=Object.freeze([
 {name:"finance_holding_create",description:"Register one holding (U.S. symbols use US:AAPL with USD cost and auto tax class) only on the owner's explicit instruction. This does not buy shares or debit the ledger. Use a unique request_id; reuse it only to resolve an uncertain receipt. No private notes accepted.",inputSchema:object({request_id,...fields},["request_id","code","shares","avg_cost","tax_category"]),annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true}},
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
  if(k==="code"){if(typeof v!=="string"||!/^(?:[0-9]{4,6}[A-Za-z]?|[Uu][Ss]:[A-Za-z][A-Za-z0-9]{0,5}(?:[.-][A-Za-z0-9]{1,2})?)$/.test(v))return null;out[k]=v.toUpperCase();}
  if(k==="name"){if(typeof v!=="string"||v.length>40||/[\x00-\x1f]/.test(v))return null;out[k]=v;}
  if(k==="shares"){if(!Number.isSafeInteger(v)||v<1||v>1000000000)return null;out[k]=v;}
  if(k==="avg_cost"){if(typeof v!=="number"||!Number.isFinite(v)||v<=0||v>1000000||Number(v.toFixed(4))!==v)return null;out[k]=v;}
  if(k==="tax_category"){if(!fields.tax_category.enum.includes(v))return null;out[k]=v;}
 }
 if(out.code?.startsWith("US:")&&out.tax_category&&out.tax_category!=="auto")return null;
 return out;
}
export function validateFinanceHoldingWrite(name,args){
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
