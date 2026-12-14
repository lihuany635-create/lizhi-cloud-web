// Candidate only; owner is supplied exclusively by the authenticated server.
import {canonicalSymbol} from "../lizhi-finance-quotes/automatic-us-quotes.mjs";
const object=(properties,required)=>({type:"object",properties,required,additionalProperties:false});
// Count places in the canonical decimal representation; never divide by a binary fraction.
// No epsilon or rounding: e.g. 0.1 + 0.2 remains over-precision and is rejected.
export function hasDecimalPlaces(value,places){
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
export const FINANCE_HOLDING_WRITE_TOOLS=Object.freeze([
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
  if(k==="code"){if(typeof v!=="string"||!/^(?:(?:[Hh][Kk]:0?[0-9]{1,4}|0?[0-9]{1,4}\.[Hh][Kk])|[0-9]{4,6}[A-Za-z]?|(?:[Uu][Ss]:)?[A-Za-z][A-Za-z0-9]{0,5}(?:[.-][A-Za-z0-9]{1,2})?)$/.test(v))return null;out[k]=canonicalSymbol(v);if(!out[k])return null;}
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
