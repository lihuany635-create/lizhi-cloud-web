import {createNativeTimeline} from "./native-timeline.mjs";

// The original editing engine, without its browser, file system or network.
// Upload/removal of actual media stays separate from timeline metadata.
const LOCAL_MEDIA = new Set(["add_media","update_media","remove_media"]);
const native = createNativeTimeline(()=>{ throw new Error("Missing edit session"); });
export const CLOUD_OPS = Object.freeze(Object.keys(native.ops).filter(k=>!k.startsWith("_")&&!LOCAL_MEDIA.has(k)));
const OPS = new Set(CLOUD_OPS);
const NONE = new Set(["__proto__","prototype","constructor"]);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
function validatePlainJSON(input) {
  let count=0;
  function check(v,depth) {
    if (++count>180000 || depth>36) throw new Error("時間軸或指令結構超出限制");
    if (v===null||typeof v==="string"||typeof v==="boolean") return;
    if (typeof v==="number"&&Number.isFinite(v)) return;
    if (Array.isArray(v)) { for(const item of v) check(item,depth+1); return; }
    if (!object(v)||Object.getPrototypeOf(v)!==Object.prototype) throw new Error("只接受 JSON 資料");
    for (const k of Object.keys(v)) {
      if (NONE.has(k)) throw new Error("不支援的保留欄位");
      check(v[k],depth+1);
    }
  }
  check(input,0);
}
export function applyCloudEdits(original, ops, requestId) {
  if (!object(original)||!Array.isArray(original.clips)) throw new Error("不是可用的立剪專案");
  if (!Array.isArray(ops)||!ops.length||ops.length>30) throw new Error("ops 必須是 1 至 30 項");
  validatePlainJSON(original);
  validatePlainJSON(ops);
  if(typeof requestId!=="string"||!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(requestId)) throw new Error("編輯請求 ID 格式錯誤");
  const p=structuredClone(original);
  let sequence=0;
  const timeline=createNativeTimeline(prefix=>`${prefix}_cloud_${requestId.replaceAll("-","")}_${sequence++}`);
  const receipts=ops.map((entry,i)=>{
    if(!object(entry)||Object.keys(entry).some(k=>k!=="op"&&k!=="args")||typeof entry.op!=="string"||!OPS.has(entry.op)||!object(entry.args))
      throw new Error("第 "+(i+1)+" 項剪輯操作不受支援");
    try {
      const result=timeline.ops[entry.op](p,entry.args);
      return {op:entry.op,...(object(result)?result:{})};
    } catch(err) {
      throw new Error(entry.op+": "+String(err?.message??err).slice(0,200));
    }
  });
  // Convert optional native properties (undefined) in the same way as the browser's JSON sync.
  const project=JSON.parse(JSON.stringify(p));
  validatePlainJSON(project);
  return {project,receipts:JSON.parse(JSON.stringify(receipts))};
}
export function stableJSON(v) {
  if(Array.isArray(v)) return "["+v.map(stableJSON).join(",")+"]";
  if(object(v)) return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stableJSON(v[k])).join(",")+"}";
  return JSON.stringify(v);
}
