import test from 'node:test';
import assert from 'node:assert/strict';
import {createCloudCore,cloudPrincipal} from '../lib/imagegraph-cloud-core.mjs';
import {handleImagegraphMCP,handleImagegraphAPI,CLOUD_TOOLS} from '../lib/imagegraph-mcp.mjs';
import {MemoryBucket} from './helpers/memory-bucket.mjs';
import {hash} from '../public/workbench/core.mjs';
const png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=','base64'));
const owner={id:'isolated-owner'},config={ownerId:owner.id,fetchImpl:async()=>new Response(png)},headers={'oai-authenticated-user-id':owner.id,'oai-authenticated-user-email':'owner@example.test'},image_file={file_id:'file-test',download_url:'https://files.oaiusercontent.com/test.png'},uid=()=>crypto.randomUUID();
async function fixture(bucket=new MemoryBucket()){
 const core=createCloudCore(bucket,{principal:owner,fetchImpl:config.fetchImpl}),project_id=uid();let revision=0;
 const write=async(operation,payload={},request_id=uid())=>{const result=await core.mutate({project_id,request_id,expected_revision:revision,operation,payload});revision=result.revision;return result};
 await write('project.create',{name:'隔離測試'});return {core,bucket,project_id,write,get revision(){return revision}};
}
async function asset(f,kind='scene'){const asset_id=uid(),version_id=uid();await f.write('asset.import',{asset_id,version_id,name:'原圖.png',kind,image_file});return {asset_id,version_id}}
async function ready(f){const a=await asset(f);const node_id=uid();await f.write('canvas.batch',{operations:[{type:'node.add',id:node_id,versionId:a.version_id,x:40,y:50},{type:'edge.add',id:uid(),from:node_id,role:'scene',subject:'空間',include:'家具位置',exclude:'文字',priority:'required',enabled:true},{type:'generation.update',shot:'驗收測試-01',instruction:'依照參考生成',preserve:'位置',changes:'光線',ratio:'16:9'}]});return {...a,node_id}}
async function call(bucket,name,args={},h=headers,c=config){const r=await handleImagegraphMCP(new Request('https://private.chatgpt.site/mcp',{method:'POST',headers:h,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})}),bucket,c);return (await r.json()).result;}

test('舊六工具逐一保留，新增工具未配置 owner 或匿名均拒絕',async()=>{
 const r=await handleImagegraphMCP(new Request('https://private.chatgpt.site/mcp',{method:'POST',body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})}),new MemoryBucket());const tools=(await r.json()).result.tools;
 for(const name of ['list_generation_tasks','read_generation_task','read_reference_image','acknowledge_generation_task','return_generation_image','return_generation_candidate'])assert.ok(tools.some(t=>t.name===name));assert.equal(new Set(tools.map(t=>t.name)).size,tools.length);assert.equal(tools.length,6+CLOUD_TOOLS.length);
 assert.equal((await call(new MemoryBucket(),'imagegraph_status',{},{})).structuredContent.error,'AUTH_REQUIRED');assert.equal((await call(new MemoryBucket(),'imagegraph_status',{},headers,{})).structuredContent.error,'OWNER_CONFIGURATION_REQUIRED');assert.equal((await call(new MemoryBucket(),'imagegraph_status',{}, {...headers,'oai-authenticated-user-id':'other'})).structuredContent.error,'OWNER_REQUIRED');
});
test('單文件 CAS：重開服務讀回、批次原子、node assetId 與版本一致',async()=>{
 const f=await fixture(),a=await ready(f),p=(await f.core.get(f.project_id)).project;assert.equal(p.nodes.find(n=>n.id===a.node_id).assetId,a.asset_id);assert.equal(p.revision,3);
 const reopened=createCloudCore(f.bucket,{principal:owner});assert.deepEqual((await reopened.get(f.project_id)).project,p);
 await assert.rejects(f.write('canvas.batch',{operations:[{type:'node.move',id:a.node_id,x:99,y:99},{type:'node.remove',id:'generation'}]}));assert.deepEqual((await reopened.get(f.project_id)).project,p);
});
test('過期 revision 與同時競爭只允許一個寫入，request_id 持久化且不同內容不能重用',async()=>{
 const f=await fixture(),revision=f.revision,id=uid(),input={project_id:f.project_id,request_id:id,expected_revision:revision,operation:'project.update',payload:{name:'first'}};
 const first=await f.core.mutate(input),replayed=await createCloudCore(f.bucket,{principal:owner}).mutate(input);assert.equal(replayed.replayed,true);assert.equal(replayed.revision,first.revision);assert.equal((await f.core.history(f.project_id)).audit.length,2);
 await assert.rejects(f.core.mutate({...input,payload:{name:'different'}}),e=>e.code==='REQUEST_ID_CONFLICT');
 const attempts=await Promise.allSettled(['a','b'].map(name=>f.core.mutate({...input,request_id:uid(),expected_revision:first.revision,payload:{name}})));assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
 await assert.rejects(f.core.mutate({...input,request_id:uid()}),e=>e.code==='REVISION_CONFLICT');
});
test('寫入成功但讀回失敗，原 request_id 恢復不重複更新；提交失敗不改畫布',async()=>{
 const f=await fixture(),original=f.bucket.get.bind(f.bucket),input={project_id:f.project_id,request_id:uid(),expected_revision:f.revision,operation:'project.update',payload:{name:'saved'}};let count=0;
 f.bucket.get=async key=>{if(++count===2)throw Error('readback lost');return original(key)};await assert.rejects(f.core.mutate(input),/readback/);f.bucket.get=original;const result=await f.core.mutate(input);assert.equal(result.replayed,true);assert.equal(result.revision,2);
 const before=await f.core.get(f.project_id),put=f.bucket.put.bind(f.bucket);f.bucket.put=async()=>{throw Error('disk failure')};await assert.rejects(f.core.mutate({...input,request_id:uid(),expected_revision:2,payload:{name:'not saved'}}));f.bucket.put=put;assert.deepEqual(await f.core.get(f.project_id),before);
});
test('跨 owner 無法讀寫同 ID；空／無效圖片及來源錯誤不建立版本',async()=>{
 const f=await fixture(),other=createCloudCore(f.bucket,{principal:{id:'other'}});await assert.rejects(other.get(f.project_id),e=>e.code==='PROJECT_NOT_FOUND');await assert.rejects(other.mutate({project_id:f.project_id,request_id:uid(),expected_revision:1,operation:'project.update',payload:{name:'attack'}}),e=>e.code==='PROJECT_NOT_FOUND');
 const bad=createCloudCore(f.bucket,{principal:owner,fetchImpl:async()=>new Response('not image')});await assert.rejects(bad.mutate({project_id:f.project_id,request_id:uid(),expected_revision:f.revision,operation:'asset.import',payload:{asset_id:uid(),version_id:uid(),name:'bad',kind:'scene',image_file}}));assert.equal((await f.core.get(f.project_id)).project.versions.length,0);
});
test('缺失或損毀原圖不編譯；固定任務不因後續畫布改變',async()=>{
 const f=await fixture();await ready(f);const run_id=uid();await f.write('run.create',{run_id,engine:'chatgpt'});const original=(await f.core.get(f.project_id)).project.runs[0];await f.write('canvas.batch',{operations:[{type:'generation.update',instruction:'新的指令'}]});assert.deepEqual((await f.core.get(f.project_id)).project.runs[0],original);
 const imageKey=[...f.bucket.values.keys()].find(k=>k.includes('/images/'));f.bucket.values.delete(imageKey);await assert.rejects(f.core.compileSpec(f.project_id,f.revision),e=>e.code==='IMAGE_BYTES_REQUIRED');
});
test('候選的 AI 品質通過不成為作者核定；可作下一張草稿參考，取消後拒絕回傳',async()=>{
 const f=await fixture();await ready(f);const run_id=uid();await f.write('run.create',{run_id,engine:'chatgpt'});const p=(await f.core.get(f.project_id)).project,candidate_id=uid();await f.write('candidate.return',{run_id,candidate_id,spec_hash:p.runs[0].spec_hash,name:'候選.png',image_file});await f.write('candidate.ai_review',{run_id,candidate_id,result:'pass',note:'合成測試'});await f.write('candidate.reference',{run_id,candidate_id,asset_id:uid()});const next=(await f.core.get(f.project_id)).project;assert.equal(next.runs[0].outputs[0].decision,'pending');assert.equal(next.runs[0].ai_reviews[0].author_accepted,false);assert.equal(next.assets.at(-1).draft_candidate,true);
 await f.write('run.control',{run_id,status:'cancelled'});await assert.rejects(f.write('candidate.return',{run_id,candidate_id:uid(),spec_hash:p.runs[0].spec_hash,name:'bad.png',image_file}),e=>e.code==='RUN_CANCELLED');
});
test('歷史還原產生新 revision，不回退收據；封存可復原且禁止一般編輯',async()=>{
 const f=await fixture();await f.write('project.update',{name:'new'});await f.write('project.restore',{revision:1});assert.equal((await f.core.get(f.project_id)).project.name,'隔離測試');assert.equal(f.revision,3);await f.write('project.archive',{archived:true});await assert.rejects(f.write('project.update',{name:'denied'}),e=>e.code==='PROJECT_ARCHIVED');await f.write('project.archive',{archived:false});assert.equal((await f.core.history(f.project_id)).audit.length,5);
});
test('網頁與 MCP 共用一份資料：MCP 建專案，HTTP 讀回，再 HTTP 更新、MCP 讀回',async()=>{
 const bucket=new MemoryBucket(),project_id=uid(),a={project_id,request_id:uid(),expected_revision:0,name:'same authority'};assert.equal((await call(bucket,'imagegraph_create_project',a)).structuredContent.read_back_verified,true);
 const response=await handleImagegraphAPI(new Request('https://private.chatgpt.site/api/imagegraph/projects/'+project_id,{headers}),bucket,config);assert.equal((await response.json()).project.name,a.name);
 const input={project_id,request_id:uid(),expected_revision:1,operation:'project.update',payload:{name:'web change'}};const write=await handleImagegraphAPI(new Request('https://private.chatgpt.site/api/imagegraph/mutate',{method:'POST',headers:{...headers,Origin:'https://private.chatgpt.site'},body:JSON.stringify(input)}),bucket,config);assert.equal(write.status,200);assert.equal((await call(bucket,'imagegraph_get_project',{project_id})).structuredContent.project.name,'web change');
 const denied=await handleImagegraphAPI(new Request('https://private.chatgpt.site/api/imagegraph/mutate',{method:'POST',headers:{...headers,Origin:'https://evil.example'},body:JSON.stringify(input)}),bucket,config);assert.equal(denied.status,403);
});

test('MCP 與一般 HTTP 寫入不能冒充作者核定，作者同來源入口核定後才可提升版本',async()=>{
 const f=await fixture();await ready(f);const run_id=uid();await f.write('run.create',{run_id,engine:'chatgpt'});let p=(await f.core.get(f.project_id)).project;const candidate_id=uid();await f.write('candidate.return',{run_id,candidate_id,spec_hash:p.runs[0].spec_hash,name:'候選.png',image_file});
 const payload={run_id,candidate_id,asset_id:uid(),version_id:uid(),kind:'continuity'};await assert.rejects(f.write('candidate.promote',payload),e=>e.code==='AUTHOR_ACCEPTANCE_REQUIRED');
 const input={project_id:f.project_id,request_id:uid(),expected_revision:f.revision,operation:'candidate.author_review',payload:{run_id,candidate_id,decision:'accepted',issues:''}};
 const normal=await handleImagegraphAPI(new Request('https://private.chatgpt.site/api/imagegraph/mutate',{method:'POST',headers:{...headers,Origin:'https://private.chatgpt.site'},body:JSON.stringify(input)}),f.bucket,config);assert.equal(normal.status,403);
 const missingOrigin=await handleImagegraphAPI(new Request('https://private.chatgpt.site/api/imagegraph/owner-review',{method:'POST',headers,body:JSON.stringify(input)}),f.bucket,config);assert.equal(missingOrigin.status,403);
 const approved=await handleImagegraphAPI(new Request('https://private.chatgpt.site/api/imagegraph/owner-review',{method:'POST',headers:{...headers,Origin:'https://private.chatgpt.site','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(input)}),f.bucket,config);assert.equal(approved.status,200);
 const promoted=await f.core.mutate({project_id:f.project_id,request_id:uid(),expected_revision:f.revision+1,operation:'candidate.promote',payload});assert.equal(promoted.read_back_verified,true);p=(await f.core.get(f.project_id)).project;assert.equal(p.assets.at(-1).currentVersionId,payload.version_id);assert.equal(p.versions.find(v=>v.id===payload.version_id).source,'accepted');
});
test('已保存原圖版本與任務不可經網頁 replace 改寫；私密下載 URL 不寫入持久狀態',async()=>{
 const f=await fixture();await ready(f);const p=(await f.core.get(f.project_id)).project,bad=structuredClone(p);bad.versions[0].sha256='a'.repeat(64);await assert.rejects(f.write('project.replace',{project:bad}),e=>e.code==='IMMUTABLE_HISTORY');
 for(const value of f.bucket.values.values())if(value.options.httpMetadata?.contentType==='application/json')assert.doesNotMatch(new TextDecoder().decode(value.data),/download_url|files.oaiusercontent/);
});
test('網頁 Cloud store 開啟既有 MCP 專案、移動節點、衝突保護；不開 IndexedDB 或裝置',async()=>{
 const {createCloudProjectStore}=await import('../public/workbench/cloud-project-store.mjs');const f=await fixture(),a=await ready(f);let calls=0;
 const fetcher=(path,options={})=>{calls++;return handleImagegraphAPI(new Request('https://private.chatgpt.site'+path,{...options,headers:{...headers,...options.headers}}),f.bucket,config)};
 const store=createCloudProjectStore({fetcher}),p=await store.get(f.project_id);p.nodes.find(n=>n.id===a.node_id).x=200;await store.save(p);assert.equal(p.revision,4);assert.equal((await f.core.get(f.project_id)).project.nodes[1].x,200);
 await f.core.mutate({project_id:f.project_id,request_id:uid(),expected_revision:4,operation:'project.update',payload:{name:'MCP newer'}});p.name='stale';await assert.rejects(store.save(p),e=>e.code==='REVISION_CONFLICT'||e.code==='project_conflict');assert.equal((await f.core.get(f.project_id)).project.name,'MCP newer');
});

test('雲端專案副本保留不可變歷史，封存可復原；舊任務不可接收新候選',async()=>{
 const f=await fixture();await ready(f);const run_id=uid();await f.write('run.create',{run_id,engine:'chatgpt'});
 const {createCloudProjectStore}=await import('../public/workbench/cloud-project-store.mjs');
 const store=createCloudProjectStore({fetcher:(path,options={})=>handleImagegraphAPI(new Request('https://private.chatgpt.site'+path,{...options,headers:{...headers,...options.headers}}),f.bucket,config)});
 const copy=await store.copy(f.project_id);assert.notEqual(copy.id,f.project_id);assert.equal(copy.versions.length,1);assert.equal(copy.runs[0].read_only_history,true);assert.equal(copy.runs[0].origin_project_id,f.project_id);
 assert.deepEqual((await f.core.image(copy.id,copy.versions[0].id)).data,png);
 await assert.rejects(f.core.mutate({project_id:copy.id,request_id:uid(),expected_revision:copy.revision,operation:'candidate.return',payload:{run_id,candidate_id:uid(),spec_hash:copy.runs[0].spec_hash,name:'bad',image_file}}),e=>e.code==='HISTORICAL_RUN_READ_ONLY');
 const archived=await store.archive(copy.id,true);assert.ok(archived.archived_at);const restored=await store.archive(copy.id,false);assert.equal(restored.archived_at,null);assert.equal((await f.core.get(f.project_id)).project.revision,f.revision);
});
test('多層分類批次失敗不局部提交；素材封存保留原圖、移除節點且可還原',async()=>{
 const f=await fixture(),a=await ready(f),parent=uid(),child=uid();await f.write('folder.batch',{operations:[{type:'folder.create',id:parent,name:'場景'},{type:'folder.create',id:child,parent_id:parent,name:'房間'},{type:'assets.move',asset_ids:[a.asset_id],folder_id:child}]});
 const before=(await f.core.get(f.project_id)).project;assert.equal(before.assets[0].folder_id,child);
 await assert.rejects(f.write('folder.batch',{operations:[{type:'folder.rename',id:child,name:'changed'},{type:'folder.create',id:uid(),parent_id:uid(),name:'missing'}]}));assert.deepEqual((await f.core.get(f.project_id)).project,before);
 await f.write('asset.archive',{asset_id:a.asset_id,archived:true});const p=(await f.core.get(f.project_id)).project;assert.equal(p.nodes.length,1);assert.equal(p.edges.length,0);assert.ok(p.assets[0].archived_at);assert.deepEqual((await f.core.image(f.project_id,a.version_id)).data,png);await f.write('asset.archive',{asset_id:a.asset_id,archived:false});
});
test('網頁原始圖片上傳同 request_id 可讀回重試；變更位元組遭拒，跨來源遭拒',async()=>{
 const f=await fixture(),input={project_id:f.project_id,request_id:uid(),expected_revision:f.revision,operation:'asset.import',payload:{asset_id:uid(),version_id:uid(),name:'upload.png',kind:'scene'}};
 const request=(bytes,origin='https://private.chatgpt.site')=>new Request('https://private.chatgpt.site/api/imagegraph/upload',{method:'POST',headers:{...headers,Origin:origin,'X-Imagegraph-Input':encodeURIComponent(JSON.stringify(input))},body:bytes});
 const first=await handleImagegraphAPI(request(png),f.bucket,config);assert.equal(first.status,200);const replay=await handleImagegraphAPI(request(png),f.bucket,config);assert.equal((await replay.json()).replayed,true);
 const changed=await handleImagegraphAPI(request(new Uint8Array([1,2,3])),f.bucket,config);assert.equal(changed.status,409);assert.equal((await changed.json()).error,'REQUEST_ID_CONFLICT');assert.equal((await handleImagegraphAPI(request(png,'https://evil.example'),f.bucket,config)).status,403);
});
test('任務可復原移至垃圾桶、候選可復原移除；歷史還原不撤回或製造作者核定',async()=>{
 const f=await fixture();await ready(f);const run_id=uid();await f.write('run.create',{run_id,engine:'chatgpt'});const fixed=(await f.core.get(f.project_id)).project.runs[0],candidate_id=uid();await f.write('candidate.return',{run_id,candidate_id,spec_hash:fixed.spec_hash,name:'candidate.png',image_file});const beforeReview=f.revision;
 await f.write('candidate.archive',{run_id,candidate_id,archived:true});assert.ok((await f.core.get(f.project_id)).project.runs[0].outputs[0].archived_at);await f.write('candidate.archive',{run_id,candidate_id,archived:false});
 const result=await f.core.mutate({project_id:f.project_id,request_id:uid(),expected_revision:f.revision,operation:'candidate.author_review',payload:{run_id,candidate_id,decision:'accepted'}},{authorAction:true});
 await f.core.mutate({project_id:f.project_id,request_id:uid(),expected_revision:result.revision,operation:'project.restore',payload:{revision:beforeReview}});let current=(await f.core.get(f.project_id)).project;assert.equal(current.runs[0].outputs[0].decision,'accepted');
 await f.core.mutate({project_id:f.project_id,request_id:uid(),expected_revision:current.revision,operation:'run.control',payload:{run_id,status:'deleted'}});current=(await f.core.get(f.project_id)).project;assert.equal(current.runs.length,0);assert.equal(current.task_trash.length,1);await f.core.mutate({project_id:f.project_id,request_id:uid(),expected_revision:current.revision,operation:'run.control',payload:{run_id,status:'restore'}});assert.equal((await f.core.get(f.project_id)).project.runs[0].outputs[0].decision,'accepted');
});

test('同雜湊異版本逐一驗來源：compile 與 run.create 均拒絕第二來源撤權',async()=>{
 const f=await fixture();const ids=[];
 for(const name of ['sourceA','sourceB']){const asset_id=uid(),version_id=uid();await f.write('asset.import',{asset_id,version_id,name,kind:'scene',drive_ref:{file_id:'drive_file_'+name,folder_id:'warehouse_root_123'},image_file});ids.push(version_id)}
 await f.write('canvas.batch',{operations:[...ids.flatMap((id,i)=>[{type:'node.add',id:'ref'+i,versionId:id,x:i*200,y:10},{type:'edge.add',id:'edge'+i,from:'ref'+i,role:'scene',subject:'space'+i,include:'layout',exclude:'',priority:'required',enabled:true}]),{type:'generation.update',instruction:'two independent sources',shot:'source-check'}]});
 const calls=[],core=createCloudCore(f.bucket,{principal:owner,drive:{read:async ref=>{calls.push(ref.file_id);if(ref.file_id.endsWith('sourceB'))throw Error('DRIVE_AUTHORIZATION_REVOKED');return {data:png,sha256:await hash(png),mime:'image/png'}}}});
 await assert.rejects(core.compileSpec(f.project_id,f.revision),/DRIVE_AUTHORIZATION_REVOKED/);assert.deepEqual(calls,['drive_file_sourceA','drive_file_sourceB']);calls.length=0;
 await assert.rejects(core.mutate({project_id:f.project_id,request_id:uid(),expected_revision:f.revision,operation:'run.create',payload:{run_id:uid(),engine:'chatgpt'}}),/DRIVE_AUTHORIZATION_REVOKED/);assert.deepEqual(calls,['drive_file_sourceA','drive_file_sourceB']);assert.equal((await f.core.get(f.project_id)).project.runs.length,0);
});
test('無後端 OAuth 時不得靠呼叫參數偽稱 Drive 來源已驗證；原圖相等只證實 bytes',async()=>{
 const f=await fixture(),asset_id=uid(),version_id=uid(),drive_ref={file_id:'claimed_drive_123',folder_id:'claimed_folder_123',provenance:'backend_verified'};
 await f.write('asset.import',{asset_id,version_id,name:'claimed',kind:'scene',drive_ref,image_file});let p=(await f.core.get(f.project_id)).project;assert.equal(p.versions[0].drive_reference_verification,'connector_claimed');assert.equal(p.versions[0].drive_ref.provenance,'connector_claimed');
 await f.write('image.link_drive',{version_id,drive_ref,image_file});p=(await f.core.get(f.project_id)).project;assert.equal(p.drive_exports[0].drive_reference_verification,'connector_claimed');assert.ok(p.drive_exports[0].bytes_verified_at);assert.equal(p.drive_exports[0].verified_at,undefined);
});
test('連續製作容量壓力：滿額拒絕不損毀既有任務；新副本可接續，明確回報資料容量',async()=>{
 const f=await fixture();await ready(f);let stopped=false,last;
 for(let i=0;i<500;i++){last=await f.core.get(f.project_id);try{await f.write('run.create',{run_id:uid(),engine:'chatgpt'})}catch(e){assert.equal(e.code,'PROJECT_CAPACITY_REACHED');stopped=true;break}}
 assert.equal(stopped,true);const current=await f.core.get(f.project_id);assert.deepEqual(current.project,last.project);assert.ok(current.capacity.bytes<=current.capacity.max_bytes);assert.ok(current.project.runs.length<500);
 const copy=await f.core.mutate({project_id:uid(),request_id:uid(),expected_revision:0,operation:'project.fork',payload:{source_project_id:f.project_id,source_revision:f.revision,name:'接續製作'}});assert.ok(copy.capacity.bytes<current.capacity.bytes);console.info('CAPACITY_EVIDENCE',JSON.stringify({runs:current.project.runs.length,bytes:current.capacity.bytes,limit:current.capacity.max_bytes,copy_bytes:copy.capacity.bytes}));
});
