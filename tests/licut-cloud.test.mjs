import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { stripTypeScriptTypes } from "node:module";
import {applyCloudEdits} from "../supabase/functions/lizhi-ai-workbench/licut-cloud.mjs";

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
  for(const a of [{clipId:"c1",out:13},{clipId:"c1",in:10.1},{clipId:"c1",filters:{}},{clipId:"c9",in:4}])
    assert.throws(()=>applyCloudEdits(fixture,[ops[2],{op:"update_clip",args:a}],id));
  assert.throws(()=>applyCloudEdits(fixture,[{op:"add_caption",args:{start:4,end:3,text:"x"}}],id));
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
