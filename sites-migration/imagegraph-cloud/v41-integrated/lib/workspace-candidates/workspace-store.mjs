// Standalone candidate storage adapter; no Site-specific code or credentials. Inject a real SHA-256 implementation and trusted evidence readers.
function createWorkspaceStore({store,sha256,ownerId,core,evidence}){
 const fail=(code)=>{throw Object.assign(Error(code),{code})};
 const check=(v,code)=>{if(!v)fail(code)};
 const id=v=>{check(typeof v==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v),"INVALID_ID");return v.toLowerCase()};
 const hash=async v=>{const h=await sha256(v);check(typeof h==="string"&&/^[a-f0-9]{64}$/.test(h),"INVALID_DIGEST");return h};
 const stable=v=>v===null||typeof v!=="object"?JSON.stringify(v):Array.isArray(v)?"["+v.map(stable).join(",")+"]":"{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join(",")+"}";
 const bytes=s=>{let n=0;for(const c of s){const x=c.codePointAt(0);n+=x<128?1:x<2048?2:x<65536?3:4}return n};
 const collections=["canvases","shared_assets","jobs","backups"],PAGE=64,MAX_PAGE=256*1024,MAX_ROOT=256*1024;
 check(typeof ownerId==="string"&&ownerId.length>0,"AUTH_REQUIRED");
 check(store&&typeof store.get==="function"&&typeof store.putImmutable==="function"&&typeof store.compareAndSet==="function"&&typeof sha256==="function"&&core,"STORAGE_REQUIRED");
 const prefix=hash(ownerId).then(h=>"image-graph/workspaces-v1/"+h+"/");
 const rootKey=async w=>(await prefix)+id(w)+"/root.json";
 const segmentKey=async(w,h)=>(await prefix)+id(w)+"/segments/"+h+".json";
 async function putSegment(w,value){
  const data=stable(value);check(bytes(data)<=MAX_PAGE,"SEGMENT_CAPACITY");
  const digest=await hash(data),key=await segmentKey(w,digest);
  const existing=await store.get(key);
  if(!existing)await store.putImmutable(key,data);
  const read=existing||await store.get(key);check(read&&await hash(read.value)===digest,"SEGMENT_WRITE_UNVERIFIED");
  return digest;
 }
 async function readSegment(w,digest){
  check(typeof digest==="string"&&/^[a-f0-9]{64}$/.test(digest),"SEGMENT_INVALID");
  const item=await store.get(await segmentKey(w,digest));check(item&&await hash(item.value)===digest,"SEGMENT_INTEGRITY_FAILED");
  return JSON.parse(item.value);
 }
 async function load(w,required=true){
  const row=await store.get(await rootKey(w));
  if(!row){if(required)fail("WORKSPACE_NOT_FOUND");return null}
  const root=JSON.parse(row.value);
  check(root.schema==="imagegraph.workspace.manifest.v1"&&root.id===id(w)&&root.owner_hash===await hash(ownerId)&&Number.isSafeInteger(root.revision),"WORKSPACE_INTEGRITY_FAILED");
  return {root,etag:row.etag};
 }
 async function writeRoot(w,etag,root){
  const value=stable(root);check(bytes(value)<=MAX_ROOT,"MANIFEST_CAPACITY");
  return store.compareAndSet(await rootKey(w),etag,value);
 }
 async function create({workspace_id,name,request_id}){
  const w=id(workspace_id),rid=id(request_id),state=core.newWorkspace(w,name),digest=await hash(stable({workspace_id:w,name:state.name,request_id:rid}));
  const old=await load(w,false);
  if(old){check(old.root.create_digest===digest,"WORKSPACE_EXISTS");return {workspace_id:w,revision:0,replayed:true,read_back_verified:true}}
  const root={schema:"imagegraph.workspace.manifest.v1",id:w,name:state.name,owner_hash:await hash(ownerId),revision:0,create_digest:digest,collections:Object.fromEntries(collections.map(k=>[k,[]])),counts:Object.fromEntries(collections.map(k=>[k,0])),receipt_pages:{},receipt_count:0};
  const ok=await writeRoot(w,null,root),read=await load(w);
  check(read.root.create_digest===digest,"WORKSPACE_EXISTS");
  return {workspace_id:w,revision:0,replayed:!ok,read_back_verified:true};
 }
 async function readCollection(w,root,k){
  check(collections.includes(k),"INVALID_COLLECTION");const result=[];
  for(const ref of root.collections[k]){const page=await readSegment(w,ref.sha256);check(Array.isArray(page)&&page.length===ref.count,"SEGMENT_INTEGRITY_FAILED");result.push(...page)}
  check(result.length===root.counts[k],"COLLECTION_INTEGRITY_FAILED");return result;
 }
 async function writeCollection(w,items,oldRefs){
  const refs=[];for(let i=0;i<items.length;i+=PAGE){const page=items.slice(i,i+PAGE),digest=await hash(stable(page)),old=oldRefs[i/PAGE];if(old?.sha256!==digest)await putSegment(w,page);refs.push({sha256:digest,count:page.length})}return refs;
 }
 async function getPage({workspace_id,collection,page=0,expected_revision}){
  const w=id(workspace_id),{root}=await load(w);check(collections.includes(collection)&&Number.isSafeInteger(page)&&page>=0,"INVALID_PAGE");
  if(expected_revision!==undefined)check(expected_revision===root.revision,"REVISION_CONFLICT");
  const refs=root.collections[collection],ref=refs[page];const items=ref?await readSegment(w,ref.sha256):[];
  check(!ref||Array.isArray(items)&&items.length===ref.count,"SEGMENT_INTEGRITY_FAILED");
  return {workspace_id:w,revision:root.revision,collection,items,total:root.counts[collection],next_page:page+1<refs.length?page+1:null};
 }
 async function getSummary(w){const {root}=await load(w);return {workspace_id:root.id,name:root.name,revision:root.revision,counts:root.counts,receipt_count:root.receipt_count,manifest_bytes:bytes(stable(root)),page_size:PAGE};}
 async function readState(w,root){const state=core.newWorkspace(w,root.name);state.revision=root.revision;for(const k of collections)state[k]=await readCollection(w,root,k);return state}
 async function receiptInfo(w,root,rid){
  const bucket=(await hash(rid)).slice(0,2),ref=root.receipt_pages[bucket],items=ref?await readSegment(w,ref.sha256):[];
  check(Array.isArray(items)&&(!ref||items.length===ref.count),"RECEIPT_INTEGRITY_FAILED");
  return {bucket,items,receipt:items.find(x=>x.request_id===rid)};
 }
 async function mutate(input){
  const w=id(input.workspace_id),rid=id(input.request_id),digest=await hash(stable({expected_revision:input.expected_revision,operations:input.operations})),{root,etag}=await load(w),prior=await receiptInfo(w,root,rid);
  if(prior.receipt){check(prior.receipt.digest===digest,"REQUEST_ID_CONFLICT");return {...prior.receipt.result,replayed:true,read_back_verified:true,current_revision:root.revision}}
  check(input.expected_revision===root.revision,"REVISION_CONFLICT");
  const state=await readState(w,root),changed=core.applyWorkspaceBatch(state,input);
  await verifyWorkspaceOperations(input.operations,changed.state,evidence,ownerId);
  const next=JSON.parse(JSON.stringify(root));next.revision=changed.revision;
  for(const k of collections){next.collections[k]=await writeCollection(w,changed.state[k],root.collections[k]);next.counts[k]=changed.state[k].length}
  const result={workspace_id:w,request_id:rid,revision:next.revision};
  const page=[...prior.items,{request_id:rid,digest,result}];check(page.length<=512,"RECEIPT_PAGE_CAPACITY");
  next.receipt_pages[prior.bucket]={sha256:await putSegment(w,page),count:page.length};next.receipt_count++;
  const won=await writeRoot(w,etag,next),read=await load(w),verified=await receiptInfo(w,read.root,rid);
  if(!verified.receipt)fail(won?"COMMIT_OUTCOME_UNKNOWN":"REVISION_CONFLICT");
  check(verified.receipt.digest===digest,"REQUEST_ID_CONFLICT");
  return {...verified.receipt.result,replayed:!won,read_back_verified:true,current_revision:read.root.revision};
 }
 async function nextAction(w){const {root}=await load(w);const state=await readState(w,root);return {...core.nextWorkspaceAction(state),workspace_id:root.id,revision:root.revision}}
 return {create,getSummary,getPage,mutate,nextAction};
}
export {createWorkspaceStore};


export async function verifyWorkspaceOperations(operations,state,evidence,ownerId){
 const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code,status:409})};
  // Evidence is obtained by an injected trusted server reader, not supplied as MCP arguments.
  const canvas=x=>state.canvases.find(c=>c.id===x);
  const job=x=>state.jobs.find(j=>j.id===x);
  const get=async(type,query)=>{check(typeof evidence?.[type]==="function","EVIDENCE_READER_REQUIRED");const e=await evidence[type]({...query,owner_id:ownerId});check(e?.owner_id===ownerId&&e.verified===true,"EVIDENCE_UNVERIFIED");return e};
  const match=(a,b)=>check(a===b,"EVIDENCE_MISMATCH");
  for(const op of operations){
   if(op.type==="canvas.register"){const p=await get("project",{project_id:op.project_id});match(p.project_id,op.project_id)}
   if(op.type==='asset.use'){const c=canvas(op.canvas_id),v=await get('asset',{project_id:c.project_id,version_id:op.version_id});match(v.sha256,op.sha256);match(v.asset_id,op.asset_id);}
   if(op.type==="asset.register"){const c=canvas(op.source_canvas_id),v=await get("asset",{project_id:c.project_id,version_id:op.version_id});match(v.project_id,c.project_id);match(v.version_id,op.version_id);match(v.sha256,op.sha256);if(op.drive_file_id)match(v.drive_file_id,op.drive_file_id)}
   if(["job.prepare","job.returned","job.saved","job.completed"].includes(op.type)){
    const j=job(op.id),c=canvas(j.canvas_id),run=await get("run",{project_id:c.project_id,run_id:j.run_id});
    match(run.project_id,c.project_id);match(run.run_id,j.run_id);match(run.spec_hash,j.spec_hash);
    if(op.type!=="job.prepare"){
     const result=await get("candidate",{project_id:c.project_id,run_id:j.run_id,candidate_id:j.candidate_id});
     match(result.project_id,c.project_id);match(result.run_id,j.run_id);match(result.candidate_id,j.candidate_id);match(result.sha256,j.sha256);
    }
    if(["job.saved","job.completed"].includes(op.type)){
     const d=await get("drive",{project_id:c.project_id,version_id:j.candidate_id,drive_file_id:j.drive_file_id});
     match(d.project_id,c.project_id);match(d.version_id,j.candidate_id);match(d.drive_file_id,j.drive_file_id);match(d.sha256,j.sha256);check(d.private_warehouse===true&&d.link_verified===true,"DRIVE_LINK_UNVERIFIED");
    }
   }
   if(op.type==="backup.record"){
    const c=canvas(op.canvas_id),b=await get("backup",{project_id:c.project_id,revision:op.revision,drive_file_id:op.drive_file_id});
    match(b.project_id,c.project_id);match(b.revision,op.revision);match(b.drive_file_id,op.drive_file_id);match(b.sha256,op.sha256);check(b.private_warehouse===true&&b.snapshot_verified===true,"BACKUP_UNVERIFIED");
   }
  }
 }
