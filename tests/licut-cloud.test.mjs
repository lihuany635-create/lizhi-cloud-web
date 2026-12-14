import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { stripTypeScriptTypes } from "node:module";
import {applyCloudEdits,CLOUD_OPS} from "../supabase/functions/lizhi-ai-workbench/licut-cloud.mjs";

import {createNativeTimeline} from "../supabase/functions/lizhi-ai-workbench/native-timeline.mjs";

const fixture={name:"fixture",fps:30,width:1920,height:1080,media:[{id:"m1",duration:12}],clips:[{id:"c1",mediaId:"m1",in:0,out:10},{id:"c2",mediaId:"m1",in:1,out:7}],captions:{items:[{id:"s0",start:0,end:2,text:"原文",words:[{text:"原文"}]}]},captionTracks:[]};
const id="1bbbe2e1-c460-43c6-853a-3ecb149a7b82";
const branch="2bbbe2e1-c460-43c6-853a-3ecb149a7b82";
const owner="3bbbe2e1-c460-43c6-853a-3ecb149a7b82";
const other="4bbbe2e1-c460-43c6-853a-3ecb149a7b82";
const ops=[{op:"update_clip",args:{clipId:"c1",in:1,out:6}},{op:"move_clip",args:{clipId:"c1",index:1}},{op:"update_caption",args:{captionId:"s0",text:"更新"}},{op:"add_caption",args:{start:3,end:5,text:"新增"}}];

test("cloud batch applies edits independently, and rejects invalid edits atomically",()=>{
  const expected=structuredClone(fixture);
  const {project,receipts}=applyCloudEdits(fixture,ops,id);
  assert.deepEqual(fixture,expected);
  assert.deepEqual(project.clips.map(c=>[c.id,c.in,c.out]),[["c2",1,7],["c1",1,6]]);
  assert.deepEqual(project.captions.items.map(c=>c.text),["更新","新增"]);
  assert.ok(!("words" in project.captions.items[0]));
  assert.equal(receipts.length,4);
  for(const a of [{clipId:"c1",out:"bad"},{clipId:"c9",in:4}])
    assert.throws(()=>applyCloudEdits(fixture,[ops[2],{op:"update_clip",args:a}],id));
  assert.throws(()=>applyCloudEdits(fixture,[{op:"add_caption",args:{start:"bad",end:3,text:"x"}}],id));
  assert.deepEqual(fixture,expected);
});

test("full MCP: owner-only, stale revision, separate versions, idempotent retry, no device queue", async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"licut-cloud-test-"));
  const originalFetch=globalThis.fetch;
  let handler,callOwner=owner;
  const versions=new Map();
  const urlBase="https://test.invalid";
  globalThis.Deno={env:{get:k=>k==="SUPABASE_URL"?urlBase:"fixture-key"},serve:h=>{handler=h}};
  const requests=[];
  globalThis.fetch=async(input,init={})=>{
    const url=new URL(input);
    const table=url.pathname.split("/").at(-1), m=init.method??"GET";
    requests.push([table,m]);
    if(table==="lizhi_production_ai_keys") return Response.json([{owner_id:callOwner,chatgpt_owner:"owner-actor"}]);
    const scope=url.searchParams.get("user_id");
    if(table==="lizhi_licut_projects") {
      assert.equal(scope,"eq."+callOwner); assert.equal(m,"GET");
      return Response.json([{rev:57,device:"fixture offline",project:fixture}]);
    }
    assert.equal(table,"lizhi_licut_cloud_versions");
    if(m==="POST") {
      const row=JSON.parse(init.body);
      assert.equal(row.user_id,callOwner);
      const key=row.user_id+"/"+row.id;
      if(!versions.has(key))versions.set(key,{...row,created_at:"2026-12-14T00:00:00Z"});
      return new Response(null,{status:201});
    }
    assert.equal(scope,"eq."+callOwner);
    const qid=url.searchParams.get("id");
    const cols=url.searchParams.get("select").split(",");
    const found=[...versions.values()].filter(v=>v.user_id===callOwner&&(!qid||qid==="eq."+v.id));
    return Response.json(found.map(v=>Object.fromEntries(cols.map(c=>[c,v[c]]))));
  };
  try {
    for(const name of ["index","side"]) {
      const src=fs.readFileSync(new URL("../supabase/functions/lizhi-ai-workbench/"+name+".ts",import.meta.url),"utf8").replace(/^import "jsr:[^"]+";$/m,"").replace("./side.ts","./side.mjs");
      fs.writeFileSync(path.join(dir,name+".mjs"),stripTypeScriptTypes(src,{mode:"transform"}));
    }
    fs.copyFileSync(new URL("../supabase/functions/lizhi-ai-workbench/licut-cloud.mjs",import.meta.url),path.join(dir,"licut-cloud.mjs"));
    fs.copyFileSync(new URL("../supabase/functions/lizhi-ai-workbench/native-timeline.mjs",import.meta.url),path.join(dir,"native-timeline.mjs"));
    await import(pathToFileURL(path.join(dir,"index.mjs")));
    const rpc=async(method,params,actor="owner-actor")=>{
      const resp=await handler(new Request(urlBase+"/functions/v1/lizhi-ai-workbench/mcp",{method:"POST",headers:{authorization:"Bearer lzp_fixture","x-lizhi-actor":actor},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})}));
      return {http:resp.status, result:(await resp.json()).result};
    };
    const call=async(name,args)=> (await rpc("tools/call",{name,arguments:args})).result;
    const found=(await rpc("tools/list")).result.tools;
    assert.deepEqual(found.filter(x=>x.name.startsWith("licut_cloud_")).map(x=>x.name),["licut_cloud_edit","licut_cloud_list","licut_cloud_version"]);
    assert.ok(found.some(t=>t.name==="licut_transport"));
    assert.equal((await rpc("tools/list",{},"stranger")).http,403);
    const args={request_id:id,label:"fixture",source_rev:57,ops};
    assert.equal((await call("licut_cloud_edit",{...args,source_rev:58})).isError,true);
    assert.equal(versions.size,0);
    const preview=(await call("licut_edit",{expected_rev:57,label:"雲端預檢:"+id+" 預檢",ops})).structuredContent;
    assert.equal(preview.state,"preview"); assert.equal(preview.saved,false); assert.equal(versions.size,0);
    assert.equal((await call("licut_edit",{label:"雲端:格式不符",expected_rev:57,ops})).isError,true);
    assert.equal((await call("licut_edit",{label:"雲端:"+id+" 直連",expected_rev:57,ops})).structuredContent.state,"saved");
    assert.equal((await call("licut_edit",{label:"雲端:"+id+" 直連",expected_rev:57,ops})).structuredContent.replayed,true);
    versions.clear();

    const got=(await call("licut_cloud_edit",args)).structuredContent;
    assert.equal(got.state,"saved"); assert.equal(got.read_back_verified,true); assert.equal(got.device_required,false); assert.equal(got.original_changed,false);
    assert.equal((await call("licut_cloud_edit",args)).structuredContent.replayed,true);
    assert.equal((await call("licut_cloud_edit",{...args,label:"different"})).isError,true);
    const follow=(await call("licut_cloud_edit",{request_id:branch,parent_version:id,label:"續作",ops:[{op:"remove_caption",args:{captionId:"s0"}}]})).structuredContent;
    assert.equal(follow.parent_id,id);assert.equal(follow.source_rev,57);
    const first=(await call("licut_cloud_version",{version_id:id})).structuredContent;
    assert.equal(first.import_file.app,"licut"); assert.equal(first.media_included,false);
    assert.equal(first.import_file.project.captions.items.length,2);
    assert.equal((await call("licut_cloud_version",{version_id:branch})).structuredContent.import_file.project.captions.items.length,1);
    assert.equal((await call("licut_cloud_list",{})).structuredContent.versions.length,2);
    callOwner=other;
    assert.equal((await call("licut_cloud_version",{version_id:id})).isError,true);
    assert.equal((await call("licut_cloud_list",{})).structuredContent.versions.length,0);
    assert.equal((await call("licut_cloud_edit",{request_id:branch,parent_version:id,label:"越權",ops})).isError,true);
    assert.ok(!requests.some(([table,m])=>table==="lizhi_licut_commands"||(table==="lizhi_licut_projects"&&m!=="GET")));
  } finally {
    globalThis.fetch=originalFetch;
    delete globalThis.Deno;
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test("all 47 original editing operations match the native engine, are repeatable, and leave input unchanged",()=>{
  let seq=0;
  const native=createNativeTimeline(p=>p+"_fixture_"+seq++);
  const base=native.blank();
  base.media=[
    {id:"movie",name:"Video",type:"video",duration:20,hasAudio:true},
    {id:"sound",name:"Audio",type:"audio",duration:20,hasAudio:true},
    {id:"image",name:"Image",type:"image",duration:3,hasAudio:false},
  ];
  const call=(op,args)=>native.ops[op](base,args);
  const first=call("add_clip",{mediaId:"movie",in:0,out:8}).clipId;
  const second=call("add_clip",{mediaId:"movie",in:8,out:15}).clipId;
  const caption=call("add_caption",{start:1,end:3,text:"字幕"}).captionId;
  const text=call("add_text",{start:1,end:3,text:"標題"}).textId;
  const music=call("add_music",{mediaId:"sound",start:1,out:6}).musicId;
  const overlay=call("add_overlay",{mediaId:"image",start:1,out:4}).overlayId;
  const marker=call("add_marker",{time:2,label:"標記"}).markerId;
  const track=call("add_caption_track",{name:"第二軌"}).track;
  call("add_lut",{id:"lut1",name:"LUT",size:32});
  call("set_keyframe",{clipId:first,prop:"scale",time:0,value:1});
  const cases={
    set_project:{name:"重命名",width:1280,height:720,fps:24}, add_clip:{mediaId:"movie",in:14,out:18},
    update_clip:{clipId:first,out:7,speed:1.5,filters:{saturation:.6}}, set_transition:{clipId:second,type:"fade",duration:.5},
    remove_clip:{clipId:first}, move_clip:{clipId:first,index:1}, split_clip:{clipId:first,time:4},
    make_mask_transition:{clipId:second,duration:1.25}, cut_ranges:{ranges:[[3,4]]},freeze_frame:{clipId:first,time:3,duration:.5},
    ripple_delete:{clipId:first},duplicate:{clipId:first},set_keyframe:{clipId:first,prop:"scale",time:1,value:1.5},
    remove_keyframe:{clipId:first,prop:"scale",time:0},clear_keyframes:{clipId:first,prop:"scale"},
    add_text:{start:5,end:8,text:"文字"},update_text:{textId:text,text:"更新"},remove_text:{textId:text},
    add_music:{mediaId:"sound",start:3,out:8},update_music:{musicId:music,volume:.25,fadeIn:1},remove_music:{musicId:music},
    ripple_trim:{clipId:first,out:6},slip_clip:{clipId:first,delta:2},split_all:{time:2},
    shift_items:{items:[{kind:"text",id:text},{kind:"music",id:music}],delta:2},remove_items:{items:[{kind:"caption",id:caption}]},
    tag_media:{mediaId:"movie",tags:["風景","第1集"],rating:5},add_overlay:{mediaId:"image",start:2,out:4},
    update_overlay:{overlayId:overlay,start:4,volume:.1},remove_overlay:{overlayId:overlay},
    add_lut:{size:16,name:"灰階"},remove_lut:{lutId:"lut1"},add_marker:{time:4,label:"段落"},update_marker:{markerId:marker,time:3},remove_marker:{markerId:marker},
    set_track:{track:"video",locked:true},set_mix:{music:.2,master:1.1},set_ducking:{enabled:true,source:"captions",level:.34,fade:.25},
    set_captions:{items:[{start:.5,end:1,text:"新字幕"}]},update_caption:{captionId:caption,text:"更正"},
    add_caption:{track,start:2,end:4,text:"新軌字幕"},remove_caption:{captionId:caption},clear_captions:{track:"main"},
    set_caption_style:{size:48,color:"#ffffff",y:.8},add_caption_track:{name:"翻譯",copyFrom:"main",keepText:true},
    update_caption_track:{track,name:"重命名字幕軌",visible:false},remove_caption_track:{track},
  };
  assert.deepEqual(Object.keys(cases).sort(),[...CLOUD_OPS].sort());
  const original=JSON.stringify(base);
  for(const [op,args] of Object.entries(cases)){
    const actual=applyCloudEdits(base,[{op,args}],id);
    assert.deepEqual(actual,applyCloudEdits(base,[{op,args}],id),op+" repeat");
    let n=0;
    const expectedTimeline=createNativeTimeline(prefix=>prefix+"_cloud_"+id.replaceAll("-","")+"_"+n++);
    const expected=structuredClone(base);
    const rc=expectedTimeline.ops[op](expected,args);
    assert.deepEqual(actual.project,JSON.parse(JSON.stringify(expected)),op);
    assert.deepEqual(actual.receipts[0],JSON.parse(JSON.stringify({op,...rc})),op);
  }
  assert.equal(JSON.stringify(base),original);
  assert.throws(()=>applyCloudEdits(base,[JSON.parse('{"op":"update_clip","args":{"clipId":"c","__proto__":{"bad":1}}}')],id));
  assert.throws(()=>applyCloudEdits(base,[{op:"_applyMusic",args:{}}],id));
  assert.throws(()=>applyCloudEdits(base,[{op:"add_media",args:{media:{}}}],id));
});
