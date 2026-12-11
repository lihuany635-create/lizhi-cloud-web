// Same-origin cloud authority. No native handles, originals or OAuth tokens are
// persisted in browser storage. Local preferences are independent of projects.
import {uid} from './core.mjs?v=cloud1';
export function createCloudProjectStore({fetcher=fetch}={}){
 const revisions=new Map(),tokens=new Map(),settings=new Map();let activeId=null;
 async function request(path,options={}){const response=await fetcher('/api/imagegraph/'+path,{credentials:'same-origin',cache:'no-store',redirect:'error',...options});let body;try{body=await response.json()}catch{throw Error('雲端回應無法讀取，請確認登入')};if(!response.ok)throw Object.assign(Error(body.error||'雲端儲存失敗'),{code:body.error==='REVISION_CONFLICT'?'project_conflict':body.error,status:response.status,...body});return body;}
 const post=body=>request('mutate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 async function get(id,{canvas=false}={}){const value=await request('projects/'+encodeURIComponent(id)+(canvas?'/canvas':''));revisions.set(id,value.revision);tokens.set(id,value.etag);return {...value.project,_cloud_capacity:value.capacity,storage_token:value.etag};}
 async function list(){let cursor,items=[];do{const page=await request('projects'+(cursor?'?cursor='+encodeURIComponent(cursor):''));items.push(...page.projects.map(x=>({...x,archived_at:x.archived?x.updated_at:null,assets:x.assets||0,runs:x.runs||0})));cursor=page.next_cursor;if(items.length>=500)break}while(cursor);return items;}
 async function save(project,active=true){
  const known=revisions.has(project.id),id=project.id;
  if(known&&project.storage_token!==tokens.get(id))throw Object.assign(Error('雲端專案已更新，請重新載入'),{code:'project_conflict'});
  if(!known&&(project.versions.length||project.runs.length||project.assets.length))throw Object.assign(Error('舊本機專案須先備份並明確遷移；原資料未修改'),{code:'migration_required'});
  if(!known){const create=await post({project_id:id,request_id:uid(),expected_revision:0,operation:'project.create',payload:{name:project.name}});revisions.set(id,create.revision);tokens.set(id,create.etag);}
  const snapshot=structuredClone(project);delete snapshot.storage_token;
  // New local data are never silently promoted/migrated. Import requires an
  // explicit backup-and-verify flow, separate from this cloud editor.
  if(!known&&(snapshot.versions.length||snapshot.runs.length||snapshot.assets.length))throw Object.assign(Error('舊本機專案請先備份，再使用明確的遷移流程；原資料未修改'),{code:'migration_required'});
  const result=await post({project_id:id,request_id:uid(),expected_revision:revisions.get(id),operation:'project.replace',payload:{project:snapshot}});
  revisions.set(id,result.revision);tokens.set(id,result.etag);project.storage_token=result.etag;project._cloud_capacity=result.capacity;project.revision=result.revision;if(active)activeId=id;
 }
 async function archive(id,archived){const current=await get(id);await post({project_id:id,request_id:uid(),expected_revision:current.revision,operation:'project.archive',payload:{archived}});return get(id)}
 async function copy(id,name){const source=await get(id),copyId=uid();await post({project_id:copyId,request_id:uid(),expected_revision:0,operation:'project.fork',payload:{source_project_id:id,source_revision:source.revision,name:name||source.name+'（副本）'}});activeId=copyId;return get(copyId)}
 return {cloud:true,getCanvas:id=>get(id,{canvas:true}),copy,archive,db:{},list,get,active:()=>activeId?get(activeId):null,activate:async id=>{activeId=id},save,getSetting:async key=>settings.get(key),setSetting:async(key,value)=>{if(/^sourceRoot|originalRoot|device/.test(key))throw Error('雲端模式不連接裝置資料夾；可切換本機備援');settings.set(key,value)}};
}
