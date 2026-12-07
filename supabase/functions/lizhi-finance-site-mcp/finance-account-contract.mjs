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
export const FINANCE_ACCOUNT_TOOLS=Object.freeze(specs.map(([action,properties,required])=>({name:"finance_account_"+action,
 description:action==="list"?"雲端同步快照：列出帳戶 ID、版本、狀態、重算餘額、資產納入與關聯數；不含私人備註。":"僅依本人明確指令管理指定帳戶；先查 ID／版本，唯一 request_id 防重、CAS 與寫入讀回。刪除是軟刪，保留交易；不執行轉帳或異動帳本。",
 inputSchema:{type:"object",additionalProperties:false,properties,required},annotations:{readOnlyHint:action==="list",destructiveHint:action==="delete",idempotentHint:true,openWorldHint:false}})));
const object=x=>!!x&&typeof x==="object"&&!Array.isArray(x);
function valid(x,s){
 if(s.type==="object")return object(x)&&Object.keys(x).every(k=>s.properties[k]&&valid(x[k],s.properties[k]))&&(s.required||[]).every(k=>Object.hasOwn(x,k))&&Object.keys(x).length>=(s.minProperties||0);
 if(s.type==="string")return typeof x==="string"&&x===x.trim()&&x.length>=(s.minLength||0)&&x.length<=(s.maxLength||Infinity)&&(!s.enum||s.enum.includes(x))&&(!s.pattern||new RegExp(s.pattern).test(x));
 if(s.type==="integer")return Number.isSafeInteger(x)&&x>=s.minimum&&x<=s.maximum;
 return s.type==="boolean"&&typeof x==="boolean";
}
export function validateFinanceAccount(name,args){
 const tool=FINANCE_ACCOUNT_TOOLS.find(t=>t.name===name);
 if(!tool||!valid(args,tool.inputSchema))return {ok:false,code:"ACCOUNTS_INVALID_ARGS"};
 const action=name.slice(16),fields=action==="create"?Object.fromEntries(Object.keys(create).filter(k=>Object.hasOwn(args,k)).map(k=>[k,args[k]])):action==="archive"?{archived:args.archived}:args.fields||{};
 return {ok:true,args:{...args,fields,state:args.state||"active"}};
}
