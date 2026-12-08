// One atomic RPC; never retry an uncertain mutation. Readback is SELECT only.
export const HOLDING_RECEIPT_FIELDS="id,code,name,shares,avg_cost,tax_category,fee_schedule,version,created_at,updated_at,deleted_at";
const SAFE=new Set(["HOLDINGS_INVALID_ARGS","HOLDINGS_NOT_FOUND","HOLDINGS_VERSION_CONFLICT","HOLDINGS_DELETED","HOLDINGS_REQUEST_CONFLICT"]);
import {validateFinanceHoldingWrite} from "./finance-holdings-write-contract.mjs";
const fail=code=>{throw Object.assign(new Error(code),{code});};
function safeRow(row){
 if(!row||typeof row.id!=="string"||!row.id||!Number.isSafeInteger(Number(row.version))||Number(row.version)<1||
 !/^(?:[0-9]{4,6}[A-Z]?|US:[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z0-9]{1,2})?)$/.test(row.code||"")||!Number.isFinite(Number(row.shares))||Number(row.shares)<=0||Number(Number(row.shares).toFixed(6))!==Number(row.shares)||(!row.code.startsWith("US:")&&!Number.isSafeInteger(Number(row.shares)))||
 !Number.isFinite(Number(row.avg_cost))||Number(row.avg_cost)>1000000||Number(row.shares)>1000000000||Number(Number(row.avg_cost).toFixed(4))!==Number(row.avg_cost)||!(Number(row.avg_cost)>0)||!["auto","stock","etf","exempt"].includes(row.tax_category))return null;
 const validation=validateFinanceHoldingWrite("finance_holding_create",{request_id:"11111111-1111-4111-8111-111111111111",code:row.code,name:row.name||"",shares:Number(row.shares),avg_cost:Number(row.avg_cost),tax_category:row.tax_category,...(row.fee_schedule!==undefined?{fee_schedule:row.fee_schedule}:{})});
 if(!validation.ok)return null;
 return Object.fromEntries(HOLDING_RECEIPT_FIELDS.split(",").map(k=>[k,row[k]??null]));
}
export async function executeFinanceHoldingWrite({db,owner},name,args){
 const action={finance_holding_create:"create",finance_holding_update:"update",finance_holding_delete:"delete"}[name];
 if(!action)fail("HOLDINGS_INVALID_ARGS");
 let response;
 try{response=await db.rpc("lizhi_finance_holding_write",{p_owner:owner,p_request_id:args.request_id,p_action:action,
  p_holding_id:args.holding_id??null,p_expected_version:args.expected_version??null,p_fields:args.fields});}
 catch{fail("HOLDINGS_RESULT_UNCERTAIN");}
 if(response.error){
  const {code,message}=response.error;
  if(SAFE.has(message))fail(message);
  if(["PGRST202","42883","42703"].includes(code))fail("HOLDINGS_SCHEMA_NOT_READY");
  if(code==="42501")fail("HOLDINGS_WRITE_DENIED");
  if(["23514","22003","22P02"].includes(code))fail("HOLDINGS_INVALID_ARGS");
  fail("HOLDINGS_RESULT_UNCERTAIN");
 }
 const receipt=response.data;
 const holding=safeRow(receipt?.holding);
 if(!holding||(args.holding_id&&holding.id!==args.holding_id)||receipt.request_id!==args.request_id||receipt.action!==action||!["applied","already_applied"].includes(receipt.status))fail("HOLDINGS_INVALID_RECEIPT");
 let read;
 try{read=await db.from("lizhi_finance_holdings").select(HOLDING_RECEIPT_FIELDS).eq("user_id",owner).eq("id",holding.id).maybeSingle();}
 catch{fail("HOLDINGS_READBACK_FAILED");}
 const current=safeRow(read.data);
 if(read.error||!current||current.id!==holding.id||Number(current.version)<Number(holding.version))fail("HOLDINGS_READBACK_FAILED");
 return {source:"supabase_synced_holdings",read_only:false,status:receipt.status,request_id:args.request_id,action,
  holding,current_holding:current,read_back_verified:true,ledger_changed:false,
  notice:"持股記錄已寫入並讀回雲端；不代表買賣成交或資金異動。裝置完成同步後可取得。"};
}
