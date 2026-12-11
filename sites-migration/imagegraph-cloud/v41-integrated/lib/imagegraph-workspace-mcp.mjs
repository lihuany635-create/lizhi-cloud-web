import {createWorkspaceService} from './imagegraph-workspace-service.mjs';
import {createDriveBackupPort} from './imagegraph-drive-backup-port.mjs';
import {ensure} from './imagegraph-segments.mjs';
const id={type:'string',format:'uuid'},str={type:'string',maxLength:4000},integer={type:'integer',minimum:0},base={workspace_id:id,expected_revision:integer,request_id:id};
const def=(name,description,properties,required,write=false)=>({name:'imagegraph_'+name,title:description,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint:!write,destructiveHint:false,idempotentHint:true,openWorldHint:false}});
export const WORKSPACE_TOOLS=[
 def('create_workspace','建立分集作品，沿用原私人儲存',{workspace_id:id,request_id:id,name:str},['workspace_id','request_id','name'],true),
 def('list_workspaces','分頁查詢本人作品',{cursor:str,limit:{type:'integer',minimum:1,maximum:50}},[]),
 def('get_workspace','讀取作品修訂與分區摘要',{workspace_id:id},['workspace_id']),
 def('workspace_page','每頁最多64筆；uses可用共用素材ID冒號作prefix查使用位置，共用素材可用kind或tag前綴',{workspace_id:id,collection:{type:'string',enum:['episodes','scenes','canvases','shared_assets','uses','jobs','backups','audit','receipts','queue']},after:str,prefix:str,limit:{type:'integer',minimum:1,maximum:64},expected_revision:integer},['workspace_id','collection']),
 def('workspace_item','依ID局部讀取；畫布亦可依專案ID查詢',{workspace_id:id,collection:{type:'string',enum:['episodes','scenes','canvases','shared_assets','uses','jobs','backups']},id:str},['workspace_id','collection','id']),
 def('workspace_mutate','原子批次：workspace.update；episode.upsert；scene.upsert；canvas.register/update/archive；asset.register/update/use；job.enqueue/prepare/returned/saved/completed/block/resume/cancel/progress；backup.record。所有生成及Drive成功狀態須伺服器讀回證據',{...base,operations:{type:'array',minItems:1,maxItems:100,items:{type:'object'}}},[...Object.keys(base),'operations'],true),
 def('create_workspace_canvas','建立或複製畫布；跨資源操作保留request_id接續紀錄',{...base,canvas_id:id,project_id:id,name:str,episode:str,scene:str,episode_id:id,scene_id:id,order:{type:'number'},source_project_id:id,source_revision:integer},[...Object.keys(base),'canvas_id','project_id','name'],true),
 def('use_shared_asset','校驗來源原圖並引用跨畫布固定版本；不自動核定候選',{...base,shared_asset_id:id,canvas_id:id,use_id:id,asset_id:id,version_id:id,project_revision:integer},[...Object.keys(base),'shared_asset_id','canvas_id','use_id','asset_id','version_id','project_revision'],true),
 def('next_workspace_action','優先接續已生成候選；不等於永久背景執行器',{workspace_id:id,after:str},['workspace_id']),
 def('workspace_operation','查詢跨資源操作、備份及恢復進度或錯誤',{request_id:id},['request_id']),
 def('project_page','分頁讀取分區專案的素材、版本、任務及歷史',{project_id:id,collection:{type:'string',enum:['assets','versions','runs','task_trash','asset_folders','history','receipts','audit']},after:str,direction:{type:'string',enum:['asc','desc']},limit:{type:'integer',minimum:1,maximum:64},expected_revision:integer},['project_id','collection']),
 def('project_capacity','查75%與90%容量警示；分區索引容量不代表整個R2用量',{project_id:id},['project_id']),
 def('backup_project','分段備份中繼資料及獨立原圖，實際Drive讀回SHA校驗；未配置後端授權時拒絕',{project_id:id,expected_revision:integer,request_id:id},['project_id','expected_revision','request_id'],true),
 def('verify_backup','讀回所有分段與原圖、核對版本清單及引用',{drive_file_id:str,sha256:str},['drive_file_id','sha256']),
 def('restore_history','從指定歷史建立新修訂，保留收據與原圖',{project_id:id,expected_revision:integer,request_id:id,history_key:str},['project_id','expected_revision','request_id','history_key'],true),
 def('restore_backup_copy','核對備份後建立隔離恢復副本；禁止覆蓋來源',{target_project_id:id,request_id:id,drive_file_id:str,sha256:str,name:str},['target_project_id','request_id','drive_file_id','sha256'],true)
];
export async function executeWorkspaceTool(name,a,{bucket,principal,drive,warehouse,fetchImpl}){
 warehouse=warehouse||await createDriveBackupPort(bucket,{ownerId:principal.id,drive});const service=await createWorkspaceService(bucket,{principal,drive,warehouse,fetchImpl}),s=service.store;
 switch(name){
  case 'imagegraph_create_workspace':return s.create(a);case 'imagegraph_list_workspaces':return s.list(a);case 'imagegraph_get_workspace':return s.getSummary(a.workspace_id);case 'imagegraph_workspace_page':return s.getPage(a);case 'imagegraph_workspace_item':return s.getItem(a.workspace_id,a.collection,a.id);case 'imagegraph_workspace_mutate':return s.mutate(a);case 'imagegraph_create_workspace_canvas':return service.createCanvas(a);case 'imagegraph_use_shared_asset':return service.useAsset(a);case 'imagegraph_next_workspace_action':return s.nextAction(a.workspace_id,a);case 'imagegraph_workspace_operation':return service.operation(a.request_id);case 'imagegraph_project_page':return service.core.page(a.project_id,a);
  case 'imagegraph_project_capacity':{const p=await service.core.canvas(a.project_id),c=p.capacity,ratio=Math.max(c.bytes/c.max_bytes,c.max_receipts?c.receipts/c.max_receipts:0);return {...c,revision:p.revision,ratio,level:ratio>=1?'full':ratio>=.9?'critical':ratio>=.75?'warning':'normal',delete_allowed:false,drive_backend_authorized:service.drive_available};}
  case 'imagegraph_backup_project':return service.backupProject(a);case 'imagegraph_verify_backup':return service.verifyBackup(a);case 'imagegraph_restore_backup_copy':return service.restoreBackup(a);case 'imagegraph_restore_history':return service.core.mutate({project_id:a.project_id,request_id:a.request_id,expected_revision:a.expected_revision,operation:'project.restore',payload:{history_key:a.history_key}});default:ensure(false,'TOOL_NOT_FOUND',404);
 }
}
