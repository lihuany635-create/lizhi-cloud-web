// Holdings AI summary: strict input rebuild, descriptive-only prompt, guarded output.
import {GatewayRequestError} from "./gateway-request-validator.mjs";

const CODE_RE=/^[0-9]{4,6}[A-Z]?$/;
const finite=(value,field)=>{const n=Number(value);if(typeof value!=="number"||!Number.isFinite(n)||Math.abs(n)>1e13)throw new GatewayRequestError(400,"INVALID_REQUEST",`${field} must be a finite number`);return n;};
const obj=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);

export function validateHoldingsRequest(body){
  if(!obj(body)||body.task!=="holdings_summary")throw new GatewayRequestError(400,"INVALID_REQUEST","task must be holdings_summary");
  const requestId=String(body.requestId||"");
  if(!/^[A-Za-z0-9-]{8,100}$/.test(requestId))throw new GatewayRequestError(400,"INVALID_REQUEST","requestId is invalid");
  const ctx=body.context;
  if(!obj(ctx)||!obj(ctx.totals)||!Array.isArray(ctx.holdings))throw new GatewayRequestError(400,"INVALID_REQUEST","context is invalid");
  if(!ctx.holdings.length||ctx.holdings.length>30)throw new GatewayRequestError(400,"INVALID_REQUEST","holdings must contain 1 to 30 rows");
  const totals={};
  for(const key of ["cost","marketValue","unrealized","unrealizedPct","dayChange","dayChangePct"])totals[key]=finite(ctx.totals[key],`totals.${key}`);
  // Rebuild from an allowlist: anything else the browser sent (notes, ids) is dropped.
  const holdings=ctx.holdings.map((row,index)=>{
    if(!obj(row)||!CODE_RE.test(String(row.code||"")))throw new GatewayRequestError(400,"INVALID_REQUEST",`holdings[${index}].code is invalid`);
    const clean={code:String(row.code),name:String(row.name||row.code).replace(/[\u0000-\u001f<>{}]/g,"").slice(0,40),etf:row.etf===true};
    for(const key of ["shares","avgCost","price","weight","unrealized","unrealizedPct","dayChangePct"])clean[key]=finite(row[key],`holdings[${index}].${key}`);
    return clean;
  });
  const missing=Array.isArray(ctx.missing)?ctx.missing.filter(code=>CODE_RE.test(String(code))).slice(0,30):[];
  // Rankings are computed here so a small local model only has to restate them, not sort.
  const pick=row=>({code:row.code,name:row.name,weight:row.weight,unrealizedPct:row.unrealizedPct});
  const byPct=holdings.slice().sort((a,b)=>b.unrealizedPct-a.unrealizedPct);
  const facts={largestWeight:pick(holdings.slice().sort((a,b)=>b.weight-a.weight)[0]),bestReturn:pick(byPct[0]),worstReturn:pick(byPct[byPct.length-1]),gainers:holdings.filter(r=>r.unrealized>0).length,losers:holdings.filter(r=>r.unrealized<0).length};
  return Object.freeze({requestId,context:Object.freeze({currency:"TWD",facts,totals,holdings,missing})});
}

export function buildHoldingsPrompt({context}){
  return [
    "你是個人記帳軟體裡的持股資料整理助理。請只根據下方 JSON 數字，用繁體中文做描述性摘要。",
    "規則：",
    "1. 不得提供買進、賣出、加碼、減碼、停損、目標價等任何投資建議或預測。",
    "2. 只能引用 JSON 內的數字，不可自行補充市場消息或其他資料。",
    "3. 內容包含：整體損益概況、今日變化、集中度、表現最好與最差的持股。排名一律照抄 facts 欄位（largestWeight／bestReturn／worstReturn），不可自行重新排序。",
    "4. 只輸出 JSON：{\"summary\":\"一段 120 字以內的摘要\",\"points\":[\"重點1\",\"重點2\",\"重點3\"]}，points 最多 4 項、每項 60 字以內。",
    "資料（金額單位：新台幣；百分比已乘 100）：",
    JSON.stringify(context)
  ].join("\n");
}

const ADVICE_RE=/(建議|應該|可以考慮|不妨)?(買進|賣出|加碼|減碼|停損|停利|出場|進場|目標價|抄底|攤平)/;
export function guardHoldingsOutput(raw){
  let parsed;
  try{parsed=JSON.parse(String(raw||""));}catch{return {valid:false,code:"MODEL_OUTPUT_INVALID"};}
  if(!obj(parsed)||typeof parsed.summary!=="string")return {valid:false,code:"MODEL_OUTPUT_INVALID"};
  const clean=text=>String(text).replace(/[\u0000-\u0008\u000b-\u001f]/g,"").trim();
  const summary=clean(parsed.summary).slice(0,400);
  if(!summary||ADVICE_RE.test(summary))return {valid:false,code:"MODEL_OUTPUT_REJECTED"};
  const points=(Array.isArray(parsed.points)?parsed.points:[]).filter(p=>typeof p==="string").map(p=>clean(p).slice(0,120)).filter(p=>p&&!ADVICE_RE.test(p)).slice(0,4);
  return {valid:true,summary,points};
}
