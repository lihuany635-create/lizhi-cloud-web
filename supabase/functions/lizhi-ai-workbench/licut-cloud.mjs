// Device-independent edits. Never touch the live device project or its queue.
export const CLOUD_OPS = ["add_caption", "update_caption", "remove_caption", "update_clip", "move_clip"];
const own = (v,k) => Object.hasOwn(v,k);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const fail = message => { throw new Error(message); };
const number = (v,k) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 86400 ? v : fail(k+" 必須是 0 至 86400 的秒數");
const str = (v,k,max=100) => typeof v === "string" && v.trim() && v.length <= max ? v : fail(k+" 格式錯誤");
const positive = (s,e,k) => { number(s,"start/in"); number(e,"end/out"); if(e-s<0.009999999) fail(k+" 的結束須晚於開始（至少 0.01 秒）"); };
const items = (t,k) => Array.isArray(t?.[k]) ? t[k] : fail("原專案缺少 "+k);
const byId = (list,id) => {
  const found = list.filter(item => item?.id === id);
  return found.length === 1 ? found[0] : fail("找不到唯一的 ID："+id);
};
const fields = {
  add_caption:["track","text","start","end"],
  update_caption:["captionId","text","start","end"],
  remove_caption:["captionId"],
  update_clip:["clipId","in","out"],
  move_clip:["clipId","index"],
};
export function applyCloudEdits(original, ops, requestId) {
  if(!object(original) || !Array.isArray(original.clips)) fail("不是可用的立剪專案");
  if(!Array.isArray(ops)||ops.length<1||ops.length>30) fail("ops 必須是 1 至 30 項");
  const p = structuredClone(original);
  const receipts = ops.map((entry,i) => {
    if(!object(entry)||Object.keys(entry).some(k=> k!=="op" && k!=="args")||!CLOUD_OPS.includes(entry.op)||!object(entry.args)) fail("第 "+(i+1)+" 項剪輯操作不受支援");
    const {op,args:a}=entry;
    if(Object.keys(a).some(k=>!fields[op].includes(k))) fail(op+" 有不支援的欄位");
    if(op==="move_clip"||op==="update_clip") {
      const c=byId(p.clips,str(a.clipId,"clipId"));
      if(op==="move_clip") {
        if(!Number.isInteger(a.index)||a.index<0||a.index>=p.clips.length) fail("index 超出片段範圍");
        p.clips.splice(p.clips.indexOf(c),1);
        p.clips.splice(a.index,0,c);
      } else {
        if(!own(a,"in")&&!own(a,"out")) fail("請提供 in 或 out");
        if(c.freeze>0) fail("定格片段不支援這項雲端剪輯");
        const start=own(a,"in")?number(a.in,"in"):c.in;
        const end=own(a,"out")?number(a.out,"out"):c.out;
        const media=byId(items(p,"media"),c.mediaId);
        const duration=number(media.duration,"素材長度");
        positive(start,end,"片段");
        if(end>duration) fail("結束時間超出素材長度");
        c.in=start; c.out=end;
      }
      return {op,clipId:c.id};
    }
    const tracks=[p.captions,...(p.captionTracks??[])];
    if(op==="add_caption") {
      const trackId=own(a,"track")?str(a.track,"track"):"main";
      const track=trackId==="main"?p.captions:byId(tracks.slice(1),trackId);
      const list=items(track,"items");
      const id="s_cloud_"+requestId.replaceAll("-","")+"_"+i;
      positive(a.start,a.end,"字幕");
      if(tracks.some(t=>items(t,"items").some(c=>c.id===id))) fail("字幕 ID 已存在；請換一個新 request_id");
      list.push({id,start:a.start,end:a.end,text:str(a.text,"字幕",5000)});
      list.sort((a,b)=>a.start-b.start);
      return {op,captionId:id};
    }
    const id=str(a.captionId,"captionId");
    const matching=tracks.flatMap(t=>items(t,"items").filter(c=>c.id===id).map(c=>[t,c]));
    if(matching.length!==1) fail("找不到唯一的字幕："+id);
    const [track,caption]=matching[0];
    if(op==="remove_caption") {
      track.items=track.items.filter(c=>c!==caption);
    } else {
      if(!own(a,"start")&&!own(a,"end")&&!own(a,"text")) fail("請提供至少一個字幕欄位");
      const start=own(a,"start")?number(a.start,"start"):caption.start;
      const end=own(a,"end")?number(a.end,"end"):caption.end;
      positive(start,end,"字幕");
      if(own(a,"text")) caption.text=str(a.text,"字幕",5000);
      if(own(a,"text")||own(a,"start")||own(a,"end")) delete caption.words;
      caption.start=start; caption.end=end;
      track.items.sort((a,b)=>a.start-b.start);
    }
    return {op,captionId:id};
  });
  return { project:p, receipts };
}
export function stableJSON(v) {
  if(Array.isArray(v)) return "["+v.map(stableJSON).join(",")+"]";
  if(object(v)) return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stableJSON(v[k])).join(",")+"}";
  return JSON.stringify(v);
}
