import {createProjectPartitions} from './imagegraph-project-partitions.mjs';
import {hash,stable,compile,uid,ROLES,validate} from '../public/workbench/core.mjs';
import {applyCanvasBatch} from '../public/workbench/cloud-canvas-mutations.mjs';
import {readProvidedImage} from './handoff-files.mjs';
import {allProjectRuns,validateTaskCollections,cancelTask,resumeTask,deleteTask,restoreTask} from '../public/workbench/task-actions.mjs';
import {createAssetFolder,renameAssetFolder,moveAssetsToFolder,removeAssetFolder,validateAssetFolders} from '../public/workbench/asset-folders.mjs';
import {rasterMime} from '../public/workbench/image-input.mjs';

export class CloudError extends Error{constructor(code,status=400,detail={}){super(code);this.code=code;this.status=status;this.detail=detail}}
export const fail=(bad,code,status=400,detail={})=>{if(bad)throw new CloudError(code,status,detail)};
const ID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i,HASH=/^[a-f0-9]{64}$/;
export const checkId=id=>{fail(typeof id!=='string'||!ID.test(id),'INVALID_ID');return id};
export const text=(x,max=16000)=>{fail(typeof x!=='string'||x.length>max,'INVALID_TEXT');return x};
const safeId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(id)&&!['__proto__','constructor','prototype'].includes(id);
const unique=list=>new Set(list.map(x=>x.id)).size===list.length;
const MAX_BYTES=2*1024*1024,MAX_RECEIPTS=2000,MAX_HISTORY=12;
export function cloudPrincipal(request,config={}){
 const id=request.headers.get('oai-authenticated-user-id'),email=request.headers.get('oai-authenticated-user-email');
 fail(!id||!email,'AUTH_REQUIRED',401);
 // Platform dispatch authenticates and replaces these headers; no browser flag,
 // tool argument or OAuth access token is accepted as an alternate principal.
 fail(!config.ownerId&&!config.ownerEmail,'OWNER_CONFIGURATION_REQUIRED',503);
 fail(config.ownerId&&id!==config.ownerId||config.ownerEmail&&email.toLowerCase()!==config.ownerEmail.toLowerCase(),'OWNER_REQUIRED',403);
 return {id};
}
export function validateCloudProject(p,{partitioned=false}={}){
 fail(!p||p.schema_version!=='0.1'||!ID.test(p.id)||!Number.isSafeInteger(p.revision)||p.revision<0,'INVALID_PROJECT');
 for(const k of ['name','shot','instruction','preserve','changes','ratio'])text(p[k]);fail(!p.name.trim()||p.name.length>200||!['16:9','9:16','1:1','4:3','3:4'].includes(p.ratio),'INVALID_PROJECT');
 for(const k of ['assets','versions','nodes','edges','runs'])fail(!Array.isArray(p[k])||!partitioned&&p[k].length>1000||!unique(p[k]),'INVALID_COLLECTION');
 fail(p.nodes.length>40||p.edges.length>100||p.nodes.filter(n=>n.id==='generation').length!==1,'INVALID_CANVAS');
 const versions=new Map(p.versions.map(v=>[v.id,v]));
 for(const v of p.versions){checkId(v.id);text(v.name,500);fail(!HASH.test(v.sha256)||!['image/png','image/jpeg','image/webp'].includes(v.mime)||!Number.isSafeInteger(v.byte_size)||v.byte_size<1||v.byte_size>10*1024*1024||v.data||v.fs_ref||v.disk_ref,'INVALID_IMAGE_VERSION');
  if(v.drive_ref){checkDriveRef(v.drive_ref)}
 }
 for(const a of p.assets){checkId(a.id);fail(!versions.has(a.currentVersionId)||versions.get(a.currentVersionId).asset_id!==a.id||!Object.hasOwn(ROLES,a.kind),'INVALID_ASSET');text(a.name,500);text(a.description||'');}
 for(const n of p.nodes){fail(!safeId(n.id)||![n.x,n.y].every(c=>Number.isFinite(c)&&Math.abs(c)<=100000)||n.id!=='generation'&&!versions.has(n.versionId),'INVALID_NODE');if(n.id!=='generation')fail(!p.assets.some(a=>a.id===n.assetId),'INVALID_NODE_ASSET')}
 for(const e of p.edges){fail(!safeId(e.id)||e.to!=='generation'||e.from==='generation'||!p.nodes.some(n=>n.id===e.from)||!Object.hasOwn(ROLES,e.role)||!['required','preferred'].includes(e.priority)||typeof e.enabled!=='boolean','INVALID_EDGE');for(const k of ['subject','include','exclude'])text(e[k]);}
 try{validateTaskCollections(p,{max:partitioned?Infinity:500})}catch{throw new CloudError('INVALID_RUN_COLLECTION')}
 for(const r of allProjectRuns(p)){checkId(r.id);fail(!Array.isArray(r.outputs)||!HASH.test(r.spec_hash)||!r.spec||r.spec.project_id!==p.id&&!(r.read_only_history&&r.origin_project_id===r.spec.project_id),'INVALID_RUN');}
 try{validateAssetFolders(p)}catch{throw new CloudError('INVALID_ASSET_FOLDERS')}
 fail(!p.canvas||![p.canvas.x,p.canvas.y,p.canvas.z].every(Number.isFinite)||p.canvas.z<.1||p.canvas.z>4,'INVALID_CANVAS');
 fail(!Array.isArray(p.groups)||p.groups.length>100||!unique(p.groups),'INVALID_GROUPS');for(const g of p.groups){fail(!safeId(g.id)||!Array.isArray(g.node_ids)||g.node_ids.some(id=>!p.nodes.some(n=>n.id===id)),'INVALID_GROUPS');text(g.name,200)}
 return p;
}
export function checkDriveRef(r){
 fail(!r||typeof r.file_id!=='string'||!/^[-\w]{10,200}$/.test(r.file_id)||typeof r.folder_id!=='string'||!/^[-\w]{10,200}$/.test(r.folder_id),'INVALID_DRIVE_REFERENCE');
 for(const k of Object.keys(r))fail(!['file_id','folder_id','version','modified_time','provenance'].includes(k),'INVALID_DRIVE_REFERENCE');
 for(const k of ['version','modified_time','provenance'])if(r[k]!==undefined)text(r[k],200);
 return r;
}
function newProject(id,name,now){return {id,schema_version:'0.1',revision:0,name:text(name,200),shot:'',instruction:'',preserve:'',changes:'',ratio:'16:9',created_at:now,updated_at:now,assets:[],versions:[],nodes:[{id:'generation',x:500,y:220}],edges:[],runs:[],task_trash:[],asset_folders:[],groups:[],canvas:{x:25,y:20,z:.85},cloud_mode:true}}
function fixNodeAssets(p){for(const group of p.groups||[])group.node_ids=group.node_ids.filter(id=>p.nodes.some(n=>n.id===id));for(const n of p.nodes)if(n.id!=='generation'){const version=p.versions.find(v=>v.id===n.versionId);const asset=p.assets.find(a=>a.id===version?.asset_id)||p.assets.find(a=>a.currentVersionId===n.versionId);fail(!asset,'ASSET_FOR_VERSION_REQUIRED');n.assetId=asset.id;}return p;}
export function createCloudCore(bucket,{principal,now=()=>new Date().toISOString(),fetchImpl=fetch,drive=null,segmented=false}={}){
 fail(!bucket,'STORAGE_UNAVAILABLE',503);fail(!principal?.id,'AUTH_REQUIRED',401);
 const ownerKey=hash(principal.id),base=ownerKey.then(h=>'image-graph/cloud-v2/'+h+'/'),projectKey=async id=>(await base)+'projects/'+checkId(id)+'.json',imageKey=async sha=>{fail(!HASH.test(sha),'INVALID_HASH');return (await base)+'images/'+sha};
 const partitions=createProjectPartitions(bucket,{ownerId:principal.id});
 async function load(id,scope={}){const object=await bucket.get(await projectKey(id));fail(!object,'PROJECT_NOT_FOUND',404);let state=await object.json();if(state.schema==='imagegraph.project.partitions.v1')state=await partitions.hydrate(state,scope);fail(state.owner_hash!==await ownerKey,'PROJECT_NOT_FOUND',404);return {state,etag:object.etag};}
 function capacity(state){if(state._partitioned)return partitions.capacity(state);return {bytes:new TextEncoder().encode(JSON.stringify(state)).length,max_bytes:MAX_BYTES,receipts:state.receipts.length,max_receipts:MAX_RECEIPTS}}
 async function get(id){const {state,etag}=await load(id);return {project:state.project,etag,revision:state.project.revision,capacity:capacity(state)};}
 async function list({cursor,limit=20}={}){fail(!Number.isInteger(limit)||limit<1||limit>50,'INVALID_LIMIT');const page=await bucket.list({prefix:(await base)+'projects/',limit,...cursor?{cursor}:{},include:['customMetadata']});return {projects:page.objects.map(o=>({id:o.customMetadata?.project_id,name:o.customMetadata?.name,revision:Number(o.customMetadata?.revision),archived:o.customMetadata?.archived==='true',assets:Number(o.customMetadata?.assets||0),runs:Number(o.customMetadata?.runs||0),updated_at:o.customMetadata?.updated_at})),next_cursor:page.truncated?page.cursor:null};}
 async function imageBytes(p,versionId,{forSpec=false}={}){
  const v=p.versions.find(v=>v.id===versionId);fail(!v,'IMAGE_VERSION_NOT_FOUND',404);let data;
  if(drive&&v.drive_ref){const live=await drive.read(v.drive_ref);data=live.data;fail(live.sha256!==v.sha256||live.mime!==v.mime||live.data.length!==v.byte_size,'DRIVE_VERSION_CHANGED',409);}
  else{const obj=await bucket.get(await imageKey(v.sha256));fail(!obj,'IMAGE_BYTES_REQUIRED',409,{version_id:versionId,drive_file_id:v.drive_ref?.file_id});data=new Uint8Array(await obj.arrayBuffer());}
  fail(data.length!==v.byte_size||rasterMime(data)!==v.mime||await hash(data)!==v.sha256,'IMAGE_INTEGRITY_FAILED',409);
  return {version:v,data};
 }
 async function validateReferences(p,spec){
  fail(spec.references.length>8,'REFERENCE_LIMIT',413);let total=0;const versions=new Set(),hashes=new Set();
  for(const ref of spec.references){if(versions.has(ref.asset_version_id))continue;const {data}=await imageBytes(p,ref.asset_version_id,{forSpec:true});versions.add(ref.asset_version_id);if(!hashes.has(ref.sha256)){total+=data.length;hashes.add(ref.sha256)}fail(total>24*1024*1024,'REFERENCE_LIMIT',413);}
 }
 async function driveEvidence(ref,meta){if(!ref)return {};checkDriveRef(ref);let provenance='connector_claimed';if(drive){const live=await drive.read(ref);fail(live.sha256!==meta.sha256||live.mime!==meta.mime||live.data.length!==meta.byte_size,'DRIVE_REFERENCE_MISMATCH',409);provenance='backend_verified'}return {drive_ref:{...structuredClone(ref),provenance},drive_reference_verification:provenance};}
 async function image(id,versionId){const {state}=await load(id,{operation:'image.read'});return imageBytes(state.project,versionId);}
 async function putImage(data,mime){const sha=await hash(data);fail(data.length>10*1024*1024||!data.length||rasterMime(data)!==mime,'INVALID_IMAGE');const key=await imageKey(sha),old=await bucket.head(key);if(!old)await bucket.put(key,data,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:mime},customMetadata:{sha256:sha}});return {sha256:sha,mime,byte_size:data.length};}
 async function mutate(input,{authorAction=false,uploadedImage,restoredProject,restoredHistory}={}){
  fail(!input||typeof input!=='object','INVALID_REQUEST');const {project_id,request_id,expected_revision,operation,payload={}}=input;checkId(project_id);checkId(request_id);text(operation,100);
  fail(!Number.isSafeInteger(expected_revision)||expected_revision<0,'INVALID_REVISION');const normalized=structuredClone(input);if(normalized.payload?.image_file)delete normalized.payload.image_file.download_url;if(uploadedImage)normalized.uploaded_sha256=await hash(uploadedImage);const digest=await hash(stable(normalized)),key=await projectKey(project_id);let old=null;
  try{old=await load(project_id,{receiptId:request_id,runId:payload.run_id,operation,historyRevision:payload.history_key??payload.revision})}catch(e){if(e.code!=='PROJECT_NOT_FOUND')throw e}
  const previous=old?.state,receipt=previous?.receipts.find(r=>r.request_id===request_id);
  if(receipt){fail(receipt.payload_hash!==digest,'REQUEST_ID_CONFLICT',409);return {...receipt.result,replayed:true,read_back_verified:true,current_revision:previous.project.revision};}
  fail(['project.create','project.fork','project.restore_archive'].includes(operation)&&!!previous,'PROJECT_EXISTS',409);fail(!['project.create','project.fork','project.restore_archive'].includes(operation)&&!previous,'PROJECT_NOT_FOUND',404);
  fail((previous?.project.revision??0)!==expected_revision,'REVISION_CONFLICT',409,{current_revision:previous?.project.revision});
  fail(!previous?._partitioned&&(previous?.receipts.length??0)>=MAX_RECEIPTS,'RECEIPT_CAPACITY_REACHED',413);
  const at=now();let p=previous?structuredClone(previous.project):newProject(project_id,payload.name||'新專案',at),extra={};
  fail(p.archived_at&&!['project.archive','project.restore'].includes(operation),'PROJECT_ARCHIVED',409);
  if(operation.startsWith('candidate.'))fail(allProjectRuns(p).find(r=>r.id===payload.run_id)?.read_only_history,'HISTORICAL_RUN_READ_ONLY',409);
  switch(operation){
   case 'project.create':break;
   case 'project.restore_archive':{fail(!restoredProject,'TRUSTED_RESTORE_REQUIRED',403);p=structuredClone(restoredProject);p.id=project_id;p.name=text(payload.name||p.name+'（備份恢復）',200);p.created_at=at;p.updated_at=at;p.archived_at=null;p.entry_copy={source:'verified_archive',project_id:restoredProject.id,revision:restoredProject.revision,source_sha256:payload.source_sha256};for(const r of allProjectRuns(p)){r.read_only_history=true;r.origin_project_id=r.spec.project_id}for(const v of p.versions)if(v.cloud_ref)v.cloud_ref.project_id=project_id;break;}

   case 'project.fork':{
    const source=(await load(checkId(payload.source_project_id))).state.project;fail(source.revision!==payload.source_revision,'REVISION_CONFLICT',409,{current_revision:source.revision});p=structuredClone(source);p.id=project_id;p.name=text(payload.name||source.name+'（副本）',200);p.created_at=at;p.updated_at=at;p.archived_at=null;p.entry_copy={source:'cloud_project',project_id:source.id,revision:source.revision};for(const r of allProjectRuns(p)){r.read_only_history=true;r.origin_project_id=r.spec.project_id;}for(const v of p.versions)if(v.cloud_ref)v.cloud_ref.project_id=project_id;break;}
   case 'project.replace':{
    const candidate=structuredClone(payload.project);fail(!candidate||candidate.id!==p.id,'PROJECT_MISMATCH');
    const clean=values=>values.map(v=>{const c=structuredClone(v);delete c.thumbnail;return c});
    fail(stable(clean(candidate.versions))!==stable(clean(p.versions))||!previous?._partitioned&&stable(candidate.runs.map(r=>({...r,outputs:r.outputs.map(o=>({...o,version:clean([o.version])[0]}))})))!==stable(p.runs.map(r=>({...r,outputs:r.outputs.map(o=>({...o,version:clean([o.version])[0]}))}))),'IMMUTABLE_HISTORY');
    for(const k of ['name','description','shot','instruction','preserve','changes','ratio','nodes','edges','assets','groups','canvas','asset_folders'])if(candidate[k]!==undefined)p[k]=candidate[k];
    fixNodeAssets(p);break;}
   case 'folder.batch':{
    fail(!Array.isArray(payload.operations)||!payload.operations.length||payload.operations.length>100,'INVALID_FOLDER_BATCH');
    try{for(const o of payload.operations){if(o.type==='folder.create')createAssetFolder(p,o.name,o.id,o.parent_id??null);else if(o.type==='folder.rename')renameAssetFolder(p,o.id,o.name);else if(o.type==='folder.remove')removeAssetFolder(p,o.id);else if(o.type==='assets.move'){fail(!Array.isArray(o.asset_ids)||o.asset_ids.some(id=>!p.assets.some(a=>a.id===id)),'ASSET_NOT_FOUND',404);moveAssetsToFolder(p,o.asset_ids,o.folder_id??null)}else throw Error('Unknown folder operation')}}catch(e){if(e instanceof CloudError)throw e;throw new CloudError('INVALID_FOLDER_BATCH')};break;}
   case 'project.update':for(const k of Object.keys(payload)){fail(!['name','description'].includes(k),'INVALID_FIELDS');text(payload[k]);p[k]=payload[k]}break;
   case 'project.archive':fail(typeof payload.archived!=='boolean','INVALID_FIELDS');p.archived_at=payload.archived?at:null;break;
   case 'canvas.batch':try{p=fixNodeAssets(applyCanvasBatch(p,{project_id,expected_revision,operations:payload.operations}));}catch(e){if(e instanceof CloudError)throw e;throw new CloudError(e.code||'INVALID_CANVAS_BATCH',e.code==='REVISION_CONFLICT'?409:400);}break;
   case 'canvas.settings':{
    for(const [k,v]of Object.entries(payload)){fail(!['x','y','z','groups'].includes(k),'INVALID_FIELDS');if(k==='groups'){fail(!Array.isArray(v)||v.length>100||new Set(v.map(g=>g.id)).size!==v.length,'INVALID_GROUPS');for(const g of v){fail(!safeId(g.id)||!Array.isArray(g.node_ids)||g.node_ids.some(id=>!p.nodes.some(n=>n.id===id)),'INVALID_GROUPS');text(g.name,200)}p.groups=structuredClone(v)}else{fail(!Number.isFinite(v)||Math.abs(v)>100000||k==='z'&&(v<.1||v>4),'INVALID_CANVAS');p.canvas[k]=v}}
    break;}
   case 'asset.import':{
    const id=checkId(payload.asset_id),versionId=checkId(payload.version_id);fail(p.assets.some(a=>a.id===id)||p.versions.some(v=>v.id===versionId),'ASSET_EXISTS',409);fail(!Object.hasOwn(ROLES,payload.kind),'INVALID_ASSET');
    let meta;if(uploadedImage)meta=await putImage(uploadedImage,rasterMime(uploadedImage));else if(payload.image_file){const decoded=await readProvidedImage({task_id:project_id,spec_hash:digest,image_file:payload.image_file},{fetchImpl});meta=await putImage(decoded.data,decoded.payload.mime)}else{fail(!drive||!payload.drive_ref,'DRIVE_AUTHORIZATION_REQUIRED',409);const live=await drive.read(checkDriveRef(payload.drive_ref));meta={sha256:live.sha256,mime:live.mime,byte_size:live.data.length};}
    if(payload.drive_ref)checkDriveRef(payload.drive_ref);
    const version={id:versionId,asset_id:id,name:text(payload.name,500),...meta,source:'cloud_import',created_at:at,...await driveEvidence(payload.drive_ref,meta),cloud_ref:{project_id,version_id:versionId}};
    p.assets.push({id,name:version.name,kind:payload.kind,description:text(payload.description||''),currentVersionId:versionId,version:1,folder_id:null});p.versions.push(version);extra={asset_id:id,version_id:versionId,sha256:meta.sha256};break;}
   case 'image.link_drive':{
    const version=p.versions.find(v=>v.id===payload.version_id);fail(!version,'IMAGE_VERSION_NOT_FOUND',404);checkDriveRef(payload.drive_ref);
    const decoded=await readProvidedImage({task_id:project_id,spec_hash:digest,image_file:payload.image_file},{fetchImpl});
    fail(decoded.payload.sha256!==version.sha256||decoded.payload.mime!==version.mime||decoded.data.length!==version.byte_size,'DRIVE_EXPORT_MISMATCH',409);
    const link={version_id:version.id,...await driveEvidence(payload.drive_ref,version),sha256:version.sha256,bytes_verified_at:at};
    const links=p.drive_exports??=[];if(!links.some(x=>x.version_id===version.id&&x.drive_ref.file_id===link.drive_ref.file_id))links.push(link);extra={version_id:version.id,drive_file_id:link.drive_ref.file_id,sha256:version.sha256};break;}
   case 'asset.archive':{const a=p.assets.find(a=>a.id===payload.asset_id);fail(!a,'ASSET_NOT_FOUND',404);fail(typeof payload.archived!=='boolean','INVALID_FIELDS');a.archived_at=payload.archived?at:null;if(payload.archived){const ids=new Set(p.nodes.filter(n=>n.versionId&&p.versions.find(v=>v.id===n.versionId)?.asset_id===a.id).map(n=>n.id));p.nodes=p.nodes.filter(n=>!ids.has(n.id));p.edges=p.edges.filter(e=>!ids.has(e.from));fixNodeAssets(p);}break;}
   case 'asset.update':{
    const a=p.assets.find(a=>a.id===payload.asset_id);fail(!a,'ASSET_NOT_FOUND',404);for(const k of Object.keys(payload)){if(k==='asset_id')continue;fail(!['name','description','kind','tags'].includes(k),'INVALID_FIELDS');if(k==='kind')fail(!Object.hasOwn(ROLES,payload[k]),'INVALID_ASSET');else if(k==='tags'){fail(!Array.isArray(payload[k])||payload[k].length>50,'INVALID_TAGS');payload[k].forEach(t=>text(t,100))}else text(payload[k],k==='name'?500:16000);a[k]=structuredClone(payload[k])}break;}
   case 'asset.version':{
    const a=p.assets.find(a=>a.id===payload.asset_id);fail(!a,'ASSET_NOT_FOUND',404);checkId(payload.version_id);fail(p.versions.some(v=>v.id===payload.version_id),'VERSION_EXISTS',409);
    const decoded=await readProvidedImage({task_id:project_id,spec_hash:digest,image_file:payload.image_file},{fetchImpl}),meta=await putImage(decoded.data,decoded.payload.mime);if(payload.drive_ref)checkDriveRef(payload.drive_ref);
    p.versions.push({id:payload.version_id,asset_id:a.id,name:text(payload.name||a.name,500),...meta,source:'cloud_import',created_at:at,...await driveEvidence(payload.drive_ref,meta),cloud_ref:{project_id,version_id:payload.version_id}});a.currentVersionId=payload.version_id;a.version++;extra={version_id:payload.version_id};break;}
   case 'run.create':{
    checkId(payload.run_id);fail(p.runs.some(r=>r.id===payload.run_id),'RUN_EXISTS',409);fail(!['chatgpt','openart','manual'].includes(payload.engine),'ENGINE_NOT_SUPPORTED');
    const check=validate(p);fail(check.errors.length,'SPEC_INVALID',400,{messages:check.errors});const compiled=await compile(p);await validateReferences(p,compiled.spec);
    p.runs.unshift({id:payload.run_id,created_at:at,...compiled,engine:payload.engine,status:'awaiting_import',outputs:[],ai_reviews:[],execution:{state:'prepared',automatic_generation:false},cloud_native:true});extra={run_id:payload.run_id,spec_hash:compiled.spec_hash};break;}
   case 'run.control':{
    fail(!['cancelled','awaiting_import','deleted','restore'].includes(payload.status),'INVALID_RUN_STATUS');const run=allProjectRuns(p).find(r=>r.id===payload.run_id);fail(!run,'RUN_NOT_FOUND',404);fail(run.read_only_history,'HISTORICAL_RUN_READ_ONLY',409);if(payload.status==='cancelled')cancelTask(p,run.id,at);else if(payload.status==='awaiting_import')resumeTask(p,run.id,at);else if(payload.status==='deleted')deleteTask(p,run.id,at);else restoreTask(p,run.id);break;}
   case 'candidate.return':{
    const run=p.runs.find(r=>r.id===payload.run_id);fail(!run,'RUN_NOT_FOUND',404);fail(run.status==='cancelled','RUN_CANCELLED',409);fail(run.spec_hash!==payload.spec_hash,'SPEC_HASH_MISMATCH',409);checkId(payload.candidate_id);fail(run.outputs.some(o=>o.id===payload.candidate_id),'CANDIDATE_EXISTS',409);
    const decoded=uploadedImage?{data:uploadedImage,payload:{mime:rasterMime(uploadedImage)}}:await readProvidedImage({task_id:run.id,spec_hash:run.spec_hash,image_file:payload.image_file},{fetchImpl}),meta=await putImage(decoded.data,decoded.payload.mime);
    if(payload.drive_ref)checkDriveRef(payload.drive_ref);
    const version={id:payload.candidate_id,asset_id:null,name:text(payload.name,500),...meta,source:'candidate',created_at:at,...await driveEvidence(payload.drive_ref,meta),cloud_ref:{project_id,version_id:payload.candidate_id},parent_run_id:run.id};p.versions.push(version);
    run.outputs.push({id:payload.candidate_id,version:structuredClone(version),decision:'pending',issues:'',reviews:[],provenance:'assistant_generated',provider:run.engine});run.status='needs_review';run.execution={...run.execution,state:'returned',automatic_generation:false};extra={candidate_id:payload.candidate_id,sha256:meta.sha256};break;}
   case 'candidate.author_review':{
    fail(!authorAction,'AUTHOR_REVIEW_REQUIRES_WEB',403);const run=p.runs.find(r=>r.id===payload.run_id),o=run?.outputs.find(o=>o.id===payload.candidate_id);fail(!o,'CANDIDATE_NOT_FOUND',404);fail(run.status==='cancelled','RUN_CANCELLED',409);fail(!['accepted','rejected'].includes(payload.decision),'INVALID_REVIEW');text(payload.issues||'',4000);o.decision=payload.decision;o.issues=payload.issues||'';o.reviews.push({decision:o.decision,issues:o.issues,reviewer:'owner-web',verification:'authenticated_owner_session',human_presence_verified:false,created_at:at});run.status=run.outputs.every(o=>o.decision!=='pending')?'reviewed':'needs_review';break;}
   case 'candidate.promote':{
    const run=p.runs.find(r=>r.id===payload.run_id),o=run?.outputs.find(o=>o.id===payload.candidate_id);fail(!o,'CANDIDATE_NOT_FOUND',404);fail(o.decision!=='accepted'||!o.reviews.some(r=>r.reviewer==='owner-web'&&r.decision==='accepted'),'AUTHOR_ACCEPTANCE_REQUIRED',403);fail(o.promoted,'CANDIDATE_ALREADY_PROMOTED',409);checkId(payload.asset_id);checkId(payload.version_id);fail(p.versions.some(v=>v.id===payload.version_id),'VERSION_EXISTS',409);
    const version={...structuredClone(o.version),id:payload.version_id,asset_id:payload.asset_id,source:'accepted',parent_output_id:o.id,cloud_ref:{project_id,version_id:payload.version_id}};p.versions.push(version);let asset=p.assets.find(a=>a.id===payload.asset_id);if(asset){asset.currentVersionId=version.id;asset.version++}else p.assets.push({id:payload.asset_id,name:'核定｜'+version.name,kind:payload.kind||'continuity',description:'經作者網頁核定',currentVersionId:version.id,version:1,folder_id:null});o.promoted=true;extra={asset_id:payload.asset_id,version_id:payload.version_id};break;}
   case 'candidate.archive':{
    const run=p.runs.find(r=>r.id===payload.run_id),o=run?.outputs.find(o=>o.id===payload.candidate_id);fail(!o,'CANDIDATE_NOT_FOUND',404);fail(typeof payload.archived!=='boolean','INVALID_FIELDS');fail(payload.archived&&(o.promoted||p.assets.some(a=>a.parent_run_id===run.id&&a.currentVersionId===o.version.id)),'CANDIDATE_IN_LIBRARY',409);o.archived_at=payload.archived?at:null;break;}
   case 'candidate.ai_review':{
    const run=p.runs.find(r=>r.id===payload.run_id),o=run?.outputs.find(o=>o.id===payload.candidate_id);fail(!o,'CANDIDATE_NOT_FOUND',404);text(payload.note,4000);fail(!['pass','needs_changes'].includes(payload.result),'INVALID_REVIEW');(run.ai_reviews??=[]).push({candidate_id:o.id,result:payload.result,note:payload.note,at,actor:'ai',author_accepted:false});break;}
   case 'candidate.reference':{
    const run=p.runs.find(r=>r.id===payload.run_id),o=run?.outputs.find(o=>o.id===payload.candidate_id);fail(!o,'CANDIDATE_NOT_FOUND',404);checkId(payload.asset_id);fail(p.assets.some(a=>a.id===payload.asset_id),'ASSET_EXISTS',409);
    const v=p.versions.find(v=>v.id===o.version.id);fail(v.asset_id,'CANDIDATE_ALREADY_REFERENCED',409);v.asset_id=payload.asset_id;p.assets.push({id:payload.asset_id,name:v.name,kind:payload.kind||'continuity',description:'未核定候選，僅作草稿參考',currentVersionId:v.id,version:1,folder_id:null,draft_candidate:true,parent_run_id:run.id});extra={asset_id:payload.asset_id,version_id:v.id};break;}
   case 'project.restore':{
    const snapshot=previous.history.find(h=>payload.history_key?h.history_key===payload.history_key:h.revision===payload.revision);fail(!snapshot,'HISTORY_NOT_FOUND',404);for(const k of ['name','description','shot','instruction','preserve','changes','ratio','nodes','edges','canvas','groups','asset_folders'])if(snapshot.project[k]!==undefined)p[k]=structuredClone(snapshot.project[k]);break;}
   default:throw new CloudError('UNKNOWN_OPERATION');
  }
  p.revision=expected_revision+1;p.updated_at=at;validateCloudProject(p,{partitioned:!!previous?._partitioned||!previous&&segmented});
  const result={project_id,request_id,revision:p.revision,operation,...extra};
  const state={...(restoredHistory?{_restoredHistory:restoredHistory}:{}),schema:'imagegraph.cloud.v1',owner_hash:await ownerKey,project:p,receipts:[...previous?.receipts||[],{request_id,payload_hash:digest,result}],audit:[...previous?.audit||[],{request_id,operation,at,revision:p.revision}],history:[...previous?.history||[],...previous?[{revision:previous.project.revision,project:previous.project}]:[]].slice(-MAX_HISTORY)};
  let written;const metadata={project_id,name:p.name.slice(0,150),revision:String(p.revision),updated_at:at,archived:String(!!p.archived_at),assets:String(p.assets.length),runs:String(p.runs.length)};
  if(previous?._partitioned||!previous&&segmented)written=await partitions.commit({key,etag:old?.etag,state,previous,metadata});
  else{const bytes=JSON.stringify(state);fail(new TextEncoder().encode(bytes).length>MAX_BYTES,'PROJECT_CAPACITY_REACHED',413);written=await bucket.put(key,bytes,{httpMetadata:{contentType:'application/json'},customMetadata:metadata,onlyIf:old?{etagMatches:old.etag}:{etagDoesNotMatch:'*'}});}
  if(!written){const latest=await load(project_id,{receiptId:request_id,runId:payload.run_id,operation});const won=latest.state.receipts.find(r=>r.request_id===request_id);if(won){fail(won.payload_hash!==digest,'REQUEST_ID_CONFLICT',409);return {...won.result,replayed:true,read_back_verified:true,current_revision:latest.state.project.revision}}throw new CloudError('REVISION_CONFLICT',409,{current_revision:latest.state.project.revision});}
  const verified=await load(project_id,{receiptId:request_id,runId:payload.run_id,operation});fail(!verified.state.receipts.some(r=>r.request_id===request_id&&r.payload_hash===digest),'COMMIT_OUTCOME_UNKNOWN',503,{request_id});
  return {...result,etag:written.etag,capacity:capacity(verified.state),read_back_verified:true,replayed:false};
 }
 async function compileSpec(id,revision){const {state}=await load(id,{operation:'compile.read'}),p=state.project;fail(p.revision!==revision,'REVISION_CONFLICT',409,{current_revision:p.revision});const check=validate(p);fail(check.errors.length,'SPEC_INVALID',400,{messages:check.errors});const value=await compile(p);await validateReferences(p,value.spec);return {...value,project_id:id,revision:p.revision};}
 async function history(id){const {state}=await load(id,{historyFull:true});return {audit:state.audit,versions:state.history.map(h=>({revision:h.revision,updated_at:h.project.updated_at,history_key:h.history_key,source_project_id:h.source_project_id})),receipts:state.receipts.map(r=>r.result)};}
 return {get,list,mutate,image,compileSpec,history,restoreOriginal:putImage,
 async readOriginalByHash(sha){const o=await bucket.get(await imageKey(sha));fail(!o,'IMAGE_BYTES_REQUIRED',409);const data=new Uint8Array(await o.arrayBuffer());fail(await hash(data)!==sha,'IMAGE_INTEGRITY_FAILED',409);return {data};},
 async exportHistory(id){const o=await bucket.get(await projectKey(id));fail(!o,'PROJECT_NOT_FOUND',404);const r=await o.json();fail(r.owner_hash!==await ownerKey,'PROJECT_NOT_FOUND',404);return r.schema==='imagegraph.project.partitions.v1'?partitions.exportHistory(r):r.history;},
 async revision(id){const h=await bucket.head(await projectKey(id));fail(!h,'PROJECT_NOT_FOUND',404);return {project_id:id,revision:Number(h.customMetadata?.revision),etag:h.etag}},
 async canvas(id){const {state,etag}=await load(id,{operation:'canvas.read'});return {project:state.project,revision:state.project.revision,etag,capacity:capacity(state)}},
 async page(id,options){const o=await bucket.get(await projectKey(id));fail(!o,'PROJECT_NOT_FOUND',404);const m=await o.json();fail(m.owner_hash!==await ownerKey,'PROJECT_NOT_FOUND',404);return partitions.page(m,options)},
 async run(id,runId){const {state}=await load(id,{runId,operation:'candidate.read'});const run=allProjectRuns(state.project).find(r=>r.id===runId);fail(!run,'RUN_NOT_FOUND',404);return run;}};
}
