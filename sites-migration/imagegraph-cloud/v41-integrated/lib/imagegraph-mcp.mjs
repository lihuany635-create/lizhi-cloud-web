import {WORKSPACE_TOOLS,executeWorkspaceTool} from './imagegraph-workspace-mcp.mjs';
import {cloudPrincipal,createCloudCore,CloudError,checkId,fail} from './imagegraph-cloud-core.mjs';
import {handleHandoffMCP} from './handoff-service.mjs';
import {readJSON,readLimited,json,checkOrigin} from './cloud-tasks.mjs';
import {createDriveWarehouse} from './imagegraph-drive.mjs';
const id={type:'string',format:'uuid'},str={type:'string',maxLength:16000},integer={type:'integer',minimum:0},obj={type:'object'},file={type:'object',properties:{download_url:{type:'string'},file_id:{type:'string'},mime_type:{type:'string'},file_name:{type:'string'}},required:['download_url','file_id'],additionalProperties:false};
const base={project_id:id,request_id:id,expected_revision:integer};
const definition=(name,description,properties={},required=[],write=false,fileParam)=>({name,title:description,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint:!write,destructiveHint:false,idempotentHint:true,openWorldHint:!!fileParam},...fileParam?{_meta:{'openai/fileParams':[fileParam]}}:{}});
const mutation=(name,description,properties,required,operation,makePayload)=>({definition:definition(name,description,{...base,...properties},[...Object.keys(base),...required],true,properties.image_file?'image_file':undefined),operation,makePayload:makePayload||((a)=>Object.fromEntries(Object.entries(a).filter(([k])=>!Object.hasOwn(base,k))))});
const mutations=[
 mutation('imagegraph_create_project','建立本人雲端專案；不建立新網站',{name:str},['name'],'project.create'),
 mutation('imagegraph_copy_project','複製本人雲端專案快照，原檔不搬移；舊任務以唯讀歷史保留',{source_project_id:id,source_revision:integer,name:str},['source_project_id','source_revision','name'],'project.fork'),
 mutation('imagegraph_update_project','修改專案名稱或說明',{name:str,description:str},[],'project.update'),
 mutation('imagegraph_archive_project','可復原封存／還原專案',{archived:{type:'boolean'}},['archived'],'project.archive'),
 mutation('imagegraph_apply_batch','原子新增、移動、換版本、移除節點與六類語意連線、編輯生成條件。operations 支援 node.add/clone/move/set_version/remove、edge.add/update/remove、generation.update；失敗整批不寫入',{operations:{type:'array',items:obj,minItems:1,maxItems:100}},['operations'],'canvas.batch'),
 mutation('imagegraph_update_folders','原子建立多層分類資料夾、重新命名、移動素材或移除分類；保留原圖。operations: folder.create(id,name,parent_id)、folder.rename(id,name)、folder.remove(id)、assets.move(asset_ids,folder_id)',{operations:{type:'array',items:obj,minItems:1,maxItems:100}},['operations'],'folder.batch'),
 mutation('imagegraph_update_canvas','設定畫布視角與節點分組；不模擬滑鼠',{x:{type:'number'},y:{type:'number'},z:{type:'number'},groups:{type:'array',items:obj}},[],'canvas.settings'),
 mutation('imagegraph_import_drive_asset','匯入私人 Drive 原圖或原生圖片檔。Drive 連接器的授權不會轉移；沒有後端 Drive 授權時需先由連接器取得 image_file，並保留 drive_ref file_id。只建立私人快照',{asset_id:id,version_id:id,name:str,description:str,kind:{type:'string',enum:['identity','scene','pose','composition','style','continuity']},drive_ref:obj,image_file:file},['asset_id','version_id','name','kind'],'asset.import'),
 mutation('imagegraph_link_drive_file','保存 Drive 後，以 Drive 連接器實際讀回的 image_file 校驗並關聯檔案；沒有後端 OAuth 時只核對 bytes，來源標為 connector_claimed；此工具本身不聲稱已上傳 Drive',{version_id:id,drive_ref:obj,image_file:file},['version_id','drive_ref','image_file'],'image.link_drive'),
 mutation('imagegraph_update_asset','修改圖片名稱、說明、分類與標籤',{asset_id:id,name:str,description:str,kind:str,tags:{type:'array',items:str}},['asset_id'],'asset.update'),
 mutation('imagegraph_archive_asset','可復原移除素材引用，保留原圖與版本；不刪 Drive 檔案',{asset_id:id,archived:{type:'boolean'}},['asset_id','archived'],'asset.archive'),
 mutation('imagegraph_create_asset_version','建立新的不可變圖片版本，歷史節點不自動換圖',{asset_id:id,version_id:id,name:str,drive_ref:obj,image_file:file},['asset_id','version_id','image_file'],'asset.version'),
 mutation('imagegraph_create_run','讀取並校驗全部參考原圖後，固定 spec_hash 建立生成任務；prepared 不代表已生成，不會自動扣付費額度',{run_id:id,engine:{type:'string',enum:['chatgpt','openart','manual']}},['run_id','engine'],'run.create'),
 mutation('imagegraph_control_run','取消或接續任務；不會自行重送生成付費請求',{run_id:id,status:{type:'string',enum:['cancelled','awaiting_import','deleted','restore']}},['run_id','status'],'run.control'),
 mutation('imagegraph_return_candidate','回傳真實生成原圖，只建立待本人驗收候選。用目前對話原檔，不可編造；可帶 Drive 檔案關聯',{run_id:id,candidate_id:id,spec_hash:str,name:str,image_file:file,drive_ref:obj},['run_id','candidate_id','spec_hash','name','image_file'],'candidate.return'),
 mutation('imagegraph_archive_candidate','可復原移除候選顯示，保留原圖、規格與稽核；已加入素材的候選先保留',{run_id:id,candidate_id:id,archived:{type:'boolean'}},['run_id','candidate_id','archived'],'candidate.archive'),
 mutation('imagegraph_review_candidate','登記 AI 品質檢查，不能冒充作者採用',{run_id:id,candidate_id:id,result:{type:'string',enum:['pass','needs_changes']},note:str},['run_id','candidate_id','result','note'],'candidate.ai_review'),
 mutation('imagegraph_promote_candidate','本人登入網頁確認後建立正式素材版本；這是 owner session 確認，不宣稱獨立證實人類實際點擊；AI 品質檢查不能代替確認',{run_id:id,candidate_id:id,asset_id:id,version_id:id,kind:str},['run_id','candidate_id','asset_id','version_id'],'candidate.promote'),
 mutation('imagegraph_use_candidate_reference','把候選加入素材，明確標示未核定草稿，供下一張參考',{run_id:id,candidate_id:id,asset_id:id,kind:str},['run_id','candidate_id','asset_id'],'candidate.reference'),
 mutation('imagegraph_restore_version','從保留歷史建立新修訂，收據與操作紀錄不倒退',{revision:integer},['revision'],'project.restore')
];
const reads=[
 definition('imagegraph_status','查雲端模式、Drive 後端授權與生成引擎能力'),
 definition('imagegraph_list_projects','分頁列出本人的雲端專案摘要',{cursor:{type:'string'},limit:{type:'integer',minimum:1,maximum:50}}),
 definition('imagegraph_get_project','取得完整雲端專案、revision 與 ETag',{project_id:id},['project_id']),
 definition('imagegraph_get_canvas','取得專案畫布節點、語意連線、視角及分組',{project_id:id},['project_id']),
 definition('imagegraph_list_assets','取得專案素材與不可變版本索引',{project_id:id},['project_id']),
 definition('imagegraph_read_asset_image','實際讀取私人圖片原圖，以 MCP 圖片回傳並核對 SHA-256',{project_id:id,version_id:id},['project_id','version_id']),
 definition('imagegraph_compile_spec','核對修訂、六種語意及原圖後編譯固定規格',{project_id:id,expected_revision:integer},['project_id','expected_revision']),
 definition('imagegraph_get_run','讀取固定生成任務及候選，不會觸發生成',{project_id:id,run_id:id},['project_id','run_id']),
 definition('imagegraph_list_candidates','列出任務候選，AI 檢查和作者驗收分開保存',{project_id:id,run_id:id},['project_id','run_id']),
 definition('imagegraph_get_history','取得操作紀錄、保留快照版本與已提交收據',{project_id:id},['project_id']),
 definition('imagegraph_search_drive_assets','在本人核准的固定 Drive 資料夾中搜尋；未配置後端 OAuth 時明確拒絕，仍可由 ChatGPT Drive 連接器搜尋',{query:str,cursor:str})
];
export const CLOUD_TOOLS=[...reads,...mutations.map(m=>m.definition),...WORKSPACE_TOOLS];
const asText=v=>({type:'text',text:JSON.stringify(v)});
const errorValue=e=>({error:e.code||'CLOUD_OPERATION_FAILED',...(e.detail||{}),status:e.status||500});
function validateArgs(tool,args){fail(!args||typeof args!=='object'||Array.isArray(args),'INVALID_ARGUMENT');const s=tool.inputSchema;for(const k of Object.keys(args))fail(!Object.hasOwn(s.properties,k),'INVALID_ARGUMENT');for(const k of s.required)fail(!Object.hasOwn(args,k),'INVALID_ARGUMENT');for(const[k,v]of Object.entries(args)){const d=s.properties[k];if(d.type==='string')fail(typeof v!=='string'||v.length>(d.maxLength||16000),'INVALID_ARGUMENT');if(d.type==='integer')fail(!Number.isSafeInteger(v)||v<(d.minimum||0)||d.maximum&&v>d.maximum,'INVALID_ARGUMENT');if(d.type==='number')fail(!Number.isFinite(v),'INVALID_ARGUMENT');if(d.type==='boolean')fail(typeof v!=='boolean','INVALID_ARGUMENT');if(d.type==='array')fail(!Array.isArray(v)||v.length>(d.maxItems||1000)||v.length<(d.minItems||0),'INVALID_ARGUMENT');if(d.type==='object')fail(!v||typeof v!=='object'||Array.isArray(v),'INVALID_ARGUMENT');if(d.format==='uuid')checkId(v);if(d.enum)fail(!d.enum.includes(v),'INVALID_ARGUMENT');}}
function resources(request,bucket,config){const principal=cloudPrincipal(request,config),drive=config.drive||((config.driveClientId&&config.driveClientSecret&&config.driveRefreshToken)?createDriveWarehouse(config):null);return {core:createCloudCore(bucket,{principal,drive,fetchImpl:config.fetchImpl,segmented:true}),drive,bucket,principal,warehouse:config.backupWarehouse,fetchImpl:config.fetchImpl};}
async function execute(name,a,available){const {core,drive}=available;if(WORKSPACE_TOOLS.some(t=>t.name===name))return executeWorkspaceTool(name,a,available);
 const mutation=mutations.find(m=>m.definition.name===name);if(mutation)return core.mutate({project_id:a.project_id,request_id:a.request_id,expected_revision:a.expected_revision,operation:mutation.operation,payload:mutation.makePayload(a)});
 if(name==='imagegraph_status')return {mode:'cloud_direct',authority:'owner-scoped R2 CAS',drive_backend_authorized:!!drive,legacy_tools_preserved:6,automatic_generation:false,engines:[{id:'chatgpt',execution:'conversation_tool'},{id:'openart',execution:'authorized_connector',paid_submission_enabled:false}],device_required:false,workspace_tools:WORKSPACE_TOOLS.length,partitioned_projects:true,drive_backup_authorized:!!drive?.backupWriteEnabled,unattended_executor_enabled:false};
 if(name==='imagegraph_list_projects')return core.list(a);
 if(name==='imagegraph_get_project')return core.get(a.project_id);
 if(name==='imagegraph_get_history')return core.history(a.project_id);
 if(name==='imagegraph_compile_spec')return core.compileSpec(a.project_id,a.expected_revision);
 if(name==='imagegraph_search_drive_assets'){fail(!drive,'DRIVE_AUTHORIZATION_REQUIRED',409);return drive.search(a.query||'',a.cursor);}
 if(name==='imagegraph_read_asset_image')return core.image(a.project_id,a.version_id);
 if(['imagegraph_get_run','imagegraph_list_candidates'].includes(name)){const run=await core.run(a.project_id,a.run_id);return name==='imagegraph_list_candidates'?{project_id:a.project_id,run_id:run.id,candidates:run.outputs,ai_reviews:run.ai_reviews}:run;}
 const {project:p}=await core.canvas(a.project_id);
 if(name==='imagegraph_get_canvas')return {project_id:p.id,revision:p.revision,nodes:p.nodes,edges:p.edges,canvas:p.canvas,groups:p.groups};
 if(name==='imagegraph_list_assets')return {project_id:p.id,revision:p.revision,assets:p.assets,versions:p.versions,drive_exports:p.drive_exports||[]};
 const run=p.runs.find(r=>r.id===a.run_id)||p.task_trash?.find(t=>t.run.id===a.run_id)?.run;fail(!run,'RUN_NOT_FOUND',404);return name==='imagegraph_list_candidates'?{project_id:p.id,run_id:run.id,candidates:run.outputs,ai_reviews:run.ai_reviews}:run;
}
export async function handleImagegraphMCP(request,bucket,config={}){
 let rpc;try{rpc=await readJSON(request,15*1024*1024)}catch{return json({error:'INVALID_JSON'},400)}
 if(rpc?.jsonrpc!=='2.0'||typeof rpc.method!=='string')return json({jsonrpc:'2.0',id:rpc?.id??null,error:{code:-32600,message:'Invalid request'}},400);
 if(rpc.method==='tools/list'){
  const legacy=await handleHandoffMCP(new Request(request.url,{method:'POST',body:JSON.stringify(rpc)}),bucket,config);const value=await legacy.json();value.result.tools.push(...CLOUD_TOOLS);return json(value);
 }
 const name=rpc.params?.name,tool=CLOUD_TOOLS.find(t=>t.name===name);
 if(rpc.method!=='tools/call'||!tool)return handleHandoffMCP(new Request(request.url,{method:'POST',headers:request.headers,body:JSON.stringify(rpc)}),bucket,config);
 try{const a=rpc.params?.arguments||{};validateArgs(tool,a);const result=await execute(name,a,resources(request,bucket,config));
  if(name==='imagegraph_read_asset_image'){let encoded='';for(let i=0;i<result.data.length;i+=16384)encoded+=String.fromCharCode(...result.data.subarray(i,i+16384));return json({jsonrpc:'2.0',id:rpc.id??null,result:{content:[asText(result.version),{type:'image',mimeType:result.version.mime,data:btoa(encoded)}]}});}
  return json({jsonrpc:'2.0',id:rpc.id??null,result:{content:[asText(result)],structuredContent:result}});
 }catch(e){const value=errorValue(e);return json({jsonrpc:'2.0',id:rpc.id??null,result:{content:[asText(value)],structuredContent:value,isError:true}});}
}
export async function handleImagegraphAPI(request,bucket,config={}){
 try{const available=resources(request,bucket,config),{core}=available,u=new URL(request.url),parts=u.pathname.replace(/^\/api\/imagegraph\/?/,'').split('/').filter(Boolean);
  if(request.method==='POST'&&parts[0]==='workspace'&&parts.length===1){checkOrigin(request);const input=await readJSON(request),tool=WORKSPACE_TOOLS.find(t=>t.name===input.tool);fail(!tool,'TOOL_NOT_FOUND',404);validateArgs(tool,input.arguments||{});return json(await executeWorkspaceTool(input.tool,input.arguments||{},available));}
  if(request.method==='GET'&&parts[0]==='projects'&&parts.length===3){if(parts[2]==='canvas')return json(await core.canvas(parts[1]));if(parts[2]==='revision')return json(await core.revision(parts[1]));if(parts[2]==='history')return json(await core.history(parts[1]));}
  if(request.method==='GET'&&parts[0]==='projects'&&parts.length===1)return json(await core.list({cursor:u.searchParams.get('cursor')||undefined}));
  if(request.method==='GET'&&parts[0]==='projects'&&parts.length===2)return json(await core.get(parts[1]));
  if(request.method==='GET'&&parts[0]==='projects'&&parts[2]==='images'&&parts.length===4){const {data,version}=await core.image(parts[1],parts[3]);return new Response(data,{headers:{'Content-Type':version.mime,'X-Image-SHA256':version.sha256,'Cache-Control':'private, no-store'}});}
  if(request.method==='POST'&&parts.length===1&&parts[0]==='upload'){checkOrigin(request);const raw=request.headers.get('X-Imagegraph-Input');fail(!raw||raw.length>8192,'INVALID_UPLOAD');let input;try{input=JSON.parse(decodeURIComponent(raw))}catch{throw new CloudError('INVALID_UPLOAD')};fail(!['asset.import','candidate.return'].includes(input.operation),'INVALID_UPLOAD');return json(await core.mutate(input,{uploadedImage:await readLimited(request,10*1024*1024)}));}
  if(request.method==='POST'&&parts.length===1&&parts[0]==='owner-review'){checkOrigin(request);fail(request.headers.get('Origin')!==u.origin||request.headers.get('Sec-Fetch-Site')!=='same-origin','OWNER_WEB_ACTION_REQUIRED',403);const input=await readJSON(request);return json(await core.mutate({...input,operation:'candidate.author_review'},{authorAction:true}));}
  if(request.method==='POST'&&parts.length===1&&parts[0]==='mutate'){checkOrigin(request);return json(await core.mutate(await readJSON(request,15*1024*1024)));}
  throw new CloudError('NOT_FOUND',404);
 }catch(e){return json(errorValue(e),e.status||500);}
}
