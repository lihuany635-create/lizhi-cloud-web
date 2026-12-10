// Candidate pure workspace/index/queue transition layer. No I/O; owner-scoped CAS, evidence verification and persistence are mandatory at integration.
function workspaceError(code){throw Object.assign(new Error(code),{code})}

function checkId(v){if(typeof v!=="string"||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v))workspaceError("INVALID_ID");return v.toLowerCase()}

function checkText(v,max=240){if(typeof v!=="string"||!v.trim()||v.length>max)workspaceError("INVALID_TEXT");return v.trim()}

function checkHash(v){if(typeof v!=="string"||!/^[a-f0-9]{64}$/.test(v))workspaceError("INVALID_HASH");return v}

function clone(v){return JSON.parse(JSON.stringify(v))}

function canonical(v){if(v===null||typeof v!=="object")return JSON.stringify(v);if(Array.isArray(v))return "["+v.map(canonical).join(",")+"]";return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")+"}"}

function newWorkspace(id,name){return {schema:"imagegraph.workspace.v1",id:checkId(id),name:checkText(name),revision:0,canvases:[],shared_assets:[],jobs:[],backups:[],receipts:[]}}

function applyWorkspaceBatch(state,input){
 const {workspace_id,request_id,expected_revision,operations}=input;
 if(checkId(workspace_id)!==state.id)workspaceError("WORKSPACE_MISMATCH");
 const rid=checkId(request_id);
 if(!Array.isArray(operations)||operations.length<1||operations.length>100)workspaceError("INVALID_BATCH");
 // A server adapter must SHA-256 this normalized payload and persist the receipt in its atomic CAS commit.
 // This pure layer retains exact canonical bytes for deterministic local replay checks.
 const fingerprint=canonical({expected_revision,operations});
 const previous=state.receipts.find(r=>r.request_id===rid);
 if(previous){if(previous.fingerprint!==fingerprint)workspaceError("REQUEST_ID_CONFLICT");return {state:clone(state),revision:previous.revision,replayed:true}}
 if(!Number.isSafeInteger(expected_revision)||expected_revision!==state.revision)workspaceError("REVISION_CONFLICT");
 if(state.receipts.length>=2000)workspaceError("WORKSPACE_RECEIPT_CAPACITY");
 const next=clone(state);
 const canvas=id=>{const item=next.canvases.find(c=>c.id===checkId(id));if(!item)workspaceError("CANVAS_NOT_FOUND");return item};
 const job=id=>{const item=next.jobs.find(j=>j.id===checkId(id));if(!item)workspaceError("JOB_NOT_FOUND");return item};
 const allowed=(o,keys)=>{if(!o||typeof o!=="object"||Array.isArray(o)||Object.keys(o).some(k=>!keys.includes(k)))workspaceError("INVALID_FIELDS")};
 for(const op of operations){
  if(!op||typeof op.type!=="string")workspaceError("INVALID_OPERATION");
  switch(op.type){
   case "canvas.register":{
    allowed(op,["type","id","project_id","episode","scene","name"]);
    const id=checkId(op.id),project_id=checkId(op.project_id);
    if(next.canvases.some(c=>c.id===id||c.project_id===project_id))workspaceError("CANVAS_EXISTS");
    if(next.canvases.length>=2000)workspaceError("CANVAS_INDEX_CAPACITY");
    next.canvases.push({id,project_id,episode:checkText(op.episode,80),scene:checkText(op.scene,80),name:checkText(op.name),archived:false});
    break;}
   case "canvas.archive":{
    allowed(op,["type","id","archived"]);
    if(typeof op.archived!=="boolean")workspaceError("INVALID_FIELDS");
    const c=canvas(op.id);
    if(op.archived&&next.jobs.some(j=>j.canvas_id===c.id&&!["completed","cancelled"].includes(j.phase)))workspaceError("CANVAS_HAS_ACTIVE_JOBS");
    c.archived=op.archived;break;}
   case "asset.register":{
    allowed(op,["type","id","source_canvas_id","version_id","sha256","name","kind","drive_file_id"]);
    const id=checkId(op.id),c=canvas(op.source_canvas_id),version_id=checkId(op.version_id),sha256=checkHash(op.sha256);
    if(next.shared_assets.some(a=>a.id===id))workspaceError("ASSET_EXISTS");
    if(!["identity","scene","pose","composition","style","continuity"].includes(op.kind))workspaceError("INVALID_KIND");
    if(next.shared_assets.length>=2000)workspaceError("ASSET_INDEX_CAPACITY");
    next.shared_assets.push({id,source_project_id:c.project_id,version_id,sha256,name:checkText(op.name),kind:op.kind,...op.drive_file_id?{drive_file_id:checkText(op.drive_file_id,200)}:{},verification:"requires_source_readback"});
    break;}
   case "job.enqueue":{
    allowed(op,["type","id","canvas_id","shot","depends_on"]);
    const id=checkId(op.id),c=canvas(op.canvas_id);
    if(c.archived)workspaceError("CANVAS_ARCHIVED");
    if(next.jobs.some(j=>j.id===id))workspaceError("JOB_EXISTS");
    if(next.jobs.length>=2000)workspaceError("JOB_INDEX_CAPACITY");
    const deps=op.depends_on??[];if(!Array.isArray(deps)||deps.length>32||new Set(deps).size!==deps.length)workspaceError("INVALID_DEPENDENCIES");
    for(const d of deps)job(d); // only prior jobs: no cycles
    next.jobs.push({id,canvas_id:c.id,shot:checkText(op.shot,120),depends_on:deps.map(checkId),phase:"queued",run_id:null,spec_hash:null,candidate_id:null,sha256:null,drive_file_id:null,error:null,checkpoint:null});
    break;}
   case "job.prepare":{
    allowed(op,["type","id","run_id","spec_hash"]);
    const j=job(op.id);if(j.phase!=="queued"||j.depends_on.some(d=>job(d).phase!=="completed"))workspaceError("JOB_NOT_READY");
    const run=checkId(op.run_id);
    if(next.jobs.some(other=>other.id!==j.id&&other.run_id===run))workspaceError("RUN_ALREADY_ASSIGNED");
    j.run_id=run;j.spec_hash=checkHash(op.spec_hash);j.phase="prepared";break;}
   case "job.returned":{
    allowed(op,["type","id","run_id","spec_hash","candidate_id","sha256"]);
    const j=job(op.id);if(j.phase!=="prepared"||j.run_id!==checkId(op.run_id)||j.spec_hash!==checkHash(op.spec_hash))workspaceError("JOB_SPEC_MISMATCH");
    j.candidate_id=checkId(op.candidate_id);j.sha256=checkHash(op.sha256);j.phase="returned";break;}
   case "job.saved":{
    allowed(op,["type","id","candidate_id","sha256","drive_file_id"]);
    const j=job(op.id);if(j.phase!=="returned"||j.candidate_id!==checkId(op.candidate_id)||j.sha256!==checkHash(op.sha256))workspaceError("JOB_OUTPUT_MISMATCH");
    j.drive_file_id=checkText(op.drive_file_id,200);j.phase="saved";break;}
   case "job.completed":{
    allowed(op,["type","id"]);
    const j=job(op.id);if(j.phase!=="saved")workspaceError("JOB_NOT_SAVED");
    j.phase="completed";break;}
   case "job.block":{
    allowed(op,["type","id","error"]);
    const j=job(op.id);if(["completed","cancelled","blocked"].includes(j.phase))workspaceError("JOB_NOT_BLOCKABLE");
    j.checkpoint=j.phase;j.error=checkText(op.error,500);j.phase="blocked";break;}
   case "job.resume":{
    allowed(op,["type","id"]);
    const j=job(op.id);if(j.phase!=="blocked")workspaceError("JOB_NOT_BLOCKED");
    j.phase=j.checkpoint;j.checkpoint=null;j.error=null;break;}
   case "job.cancel":{
    allowed(op,["type","id"]);
    const j=job(op.id);if(["completed","cancelled"].includes(j.phase))workspaceError("JOB_NOT_CANCELLABLE");
    j.phase="cancelled";break;}
   case "backup.record":{
    allowed(op,["type","canvas_id","revision","sha256","drive_file_id"]);
    const c=canvas(op.canvas_id);
    if(!Number.isSafeInteger(op.revision)||op.revision<0)workspaceError("INVALID_REVISION");
    const sha=checkHash(op.sha256),file=checkText(op.drive_file_id,200);
    const existing=next.backups.find(b=>b.canvas_id===c.id&&b.revision===op.revision);
    if(existing&&(existing.sha256!==sha||existing.drive_file_id!==file))workspaceError("BACKUP_CONFLICT");
    if(!existing){if(next.backups.length>=2000)workspaceError("BACKUP_INDEX_CAPACITY");next.backups.push({canvas_id:c.id,project_id:c.project_id,revision:op.revision,sha256:sha,drive_file_id:file,verification:"requires_connector_readback"})}
    break;}
   default:workspaceError("INVALID_OPERATION");
  }
 }
 next.revision++;next.receipts.push({request_id:rid,fingerprint,revision:next.revision});
 return {state:next,revision:next.revision,replayed:false};
}

function nextWorkspaceAction(state){
 // First recover in-progress work. The caller must reconcile real Site/Drive receipts
 // before acting; this function never automatically submits generation or claims a write.
 const active=state.jobs.find(j=>["prepared","returned","saved"].includes(j.phase));
 if(active)return {job_id:active.id,phase:active.phase,action:{prepared:"reconcile_run_before_generation",returned:"reconcile_drive_before_upload",saved:"verify_link_then_complete"}[active.phase],run_id:active.run_id,candidate_id:active.candidate_id,sha256:active.sha256,drive_file_id:active.drive_file_id};
 const queued=state.jobs.find(j=>j.phase==="queued"&&j.depends_on.every(d=>state.jobs.some(k=>k.id===d&&k.phase==="completed")));
 return queued?{job_id:queued.id,phase:"queued",action:"prepare_fixed_spec"}:{action:"none",blocked:state.jobs.filter(j=>j.phase==="blocked").map(j=>({job_id:j.id,checkpoint:j.checkpoint,error:j.error}))};
}
export {newWorkspace,applyWorkspaceBatch,nextWorkspaceAction};
