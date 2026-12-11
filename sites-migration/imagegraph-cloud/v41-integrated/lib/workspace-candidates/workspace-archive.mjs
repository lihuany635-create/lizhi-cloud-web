// Standalone archive service. Trusted connector and snapshot/restore ports required; no credentials or Site dependency.
function createArchiveService({archive,sha256,ownerId,source,restore,maxPartBytes=262144}){
 const fail=code=>{throw Object.assign(Error(code),{code})};
 const check=(b,c)=>{if(!b)fail(c)};
 const stable=v=>{if(v===null||typeof v==="boolean"||typeof v==="string"||typeof v==="number"&&Number.isFinite(v))return JSON.stringify(v);if(Array.isArray(v))return "["+v.map(stable).join(",")+"]";check(v&&typeof v==="object"&&Object.getPrototypeOf(v)===Object.prototype,"INVALID_JSON");return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join(",")+"}"};
 const id=v=>{check(typeof v==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v),"INVALID_ID");return v.toLowerCase()};
 const bytes=s=>{let n=0;for(const c of s){const x=c.codePointAt(0);n+=x<128?1:x<2048?2:x<65536?3:4}return n};
 const digest=async s=>{const h=await sha256(s);check(/^[a-f0-9]{64}$/.test(h),"INVALID_HASH");return h};
 check(typeof ownerId==="string"&&ownerId.length>0&&typeof sha256==="function","AUTH_REQUIRED");
 check(archive&&source&&typeof archive.find==="function"&&typeof archive.put==="function"&&typeof archive.read==="function"&&typeof source.readSnapshot==="function","PORT_REQUIRED");
 check(Number.isSafeInteger(maxPartBytes)&&maxPartBytes>=1024&&maxPartBytes<=1048576,"INVALID_LIMIT");
 const ownerHash=digest(ownerId);
 const allowed=["canvas","assets","versions","runs","receipts","audit","history","folders"];
 const secretKeys=new Set(["access_token","refresh_token","authorization","client_secret","download_url","downloadUrl","signed_url","signedUrl","image_base64","image_file"]);
 function noSecrets(v){if(v&&typeof v==="object"){for(const [k,x] of Object.entries(v)){check(!secretKeys.has(k),"SECRET_OR_INLINE_IMAGE");noSecrets(x)}}}
 async function readVerified(fileId,expectedHash,expectedKey){
  const v=await archive.read({file_id:fileId,owner_id:ownerId});
  check(v?.owner_id===ownerId&&v.private_warehouse===true&&v.key===expectedKey&&typeof v.text==="string"&&v.file_id===fileId,"ARCHIVE_SCOPE_UNVERIFIED");
  check(await digest(v.text)===expectedHash,"ARCHIVE_HASH_MISMATCH");return v.text;
 }
 async function savePart(key,text){
  const hash=await digest(text);
  const candidates=await archive.find({key,owner_id:ownerId});
  check(Array.isArray(candidates),"ARCHIVE_SEARCH_UNVERIFIED");
  check(candidates.length<=1,"ARCHIVE_DUPLICATE_CONFLICT");
  let fileId=candidates[0]?.file_id;
  if(!fileId){
   // No blind retry: caller must reconcile by deterministic key after any uncertain outcome.
   const row=await archive.put({key,text,owner_id:ownerId,sha256:hash});
   check(row?.file_id,"ARCHIVE_WRITE_UNKNOWN");fileId=row.file_id;
  }
  await readVerified(fileId,hash,key);return {key,file_id:fileId,sha256:hash,bytes:bytes(text)};
 }
 async function backup({project_id,expected_revision}){
  const p=id(project_id);check(Number.isSafeInteger(expected_revision)&&expected_revision>=0,"INVALID_REVISION");
  const snapshot=await source.readSnapshot({project_id:p,expected_revision,owner_id:ownerId});
  check(snapshot?.verified===true&&snapshot.owner_id===ownerId&&snapshot.project_id===p&&snapshot.revision===expected_revision,"SNAPSHOT_UNVERIFIED");
  const data=snapshot.sections;check(data&&typeof data==="object"&&Object.keys(data).every(k=>allowed.includes(k))&&Array.isArray(data.canvas)&&data.canvas.length===1,"INVALID_SNAPSHOT");
  noSecrets(data);
  const rootPrefix="ig-archive-v1/"+await ownerHash+"/"+p+"/"+expected_revision;
  const refs=[],counts={};
  for(const section of allowed){
   const rows=data[section]??[];check(Array.isArray(rows),"INVALID_SECTION");counts[section]=rows.length;
   let page=[],index=0;
   const make=rows=>stable({schema:"imagegraph.archive.part.v1",project_id:p,revision:expected_revision,section,index,rows});
   async function flush(){if(!page.length)return;const text=make(page);check(bytes(text)<=maxPartBytes,"PART_TOO_LARGE");const hash=await digest(text),key=rootPrefix+"/"+section+"-"+index+"-"+hash+".json";refs.push({section,index,count:page.length,...await savePart(key,text)});page=[];index++}
   for(const row of rows){const trial=[...page,row];if(bytes(make(trial))>maxPartBytes){await flush();page=[row];check(bytes(make(page))<=maxPartBytes,"ROW_TOO_LARGE")}else page=trial}
   await flush();
  }
  const manifest={schema:"imagegraph.archive.manifest.v1",owner_hash:await ownerHash,project_id:p,revision:expected_revision,counts,parts:refs};
  const text=stable(manifest);check(bytes(text)<=1048576,"MANIFEST_TOO_LARGE");
  const hash=await digest(text),key=rootPrefix+"/manifest-"+hash+".json";
  const record=await savePart(key,text);
  return {project_id:p,revision:expected_revision,manifest:record,counts,parts:refs.length,verified:true};
 }
 async function recover({project_id,revision,manifest}){
  const p=id(project_id);check(Number.isSafeInteger(revision)&&revision>=0,"INVALID_REVISION");
  const prefix="ig-archive-v1/"+await ownerHash+"/"+p+"/"+revision;
  check(manifest?.key===prefix+"/manifest-"+manifest.sha256+".json","MANIFEST_SCOPE_MISMATCH");
  const text=await readVerified(manifest.file_id,manifest.sha256,manifest.key),m=JSON.parse(text);
  check(m.schema==="imagegraph.archive.manifest.v1"&&m.owner_hash===await ownerHash&&m.project_id===p&&m.revision===revision&&Array.isArray(m.parts)&&m.parts.length<=4096,"MANIFEST_INVALID");
  check(m.counts&&Object.keys(m.counts).length===allowed.length&&allowed.every(k=>Number.isSafeInteger(m.counts[k])&&m.counts[k]>=0),"MANIFEST_INVALID");
  const result=Object.fromEntries(allowed.map(k=>[k,[]])),indices=Object.fromEntries(allowed.map(k=>[k,0]));
  for(const ref of m.parts){
   check(allowed.includes(ref.section)&&ref.index===indices[ref.section]++&&ref.key===prefix+"/"+ref.section+"-"+ref.index+"-"+ref.sha256+".json","PART_SCOPE_MISMATCH");
   const raw=await readVerified(ref.file_id,ref.sha256,ref.key),part=JSON.parse(raw);
   check(bytes(raw)===ref.bytes&&part.schema==="imagegraph.archive.part.v1"&&part.project_id===p&&part.revision===revision&&part.section===ref.section&&part.index===ref.index&&Array.isArray(part.rows)&&part.rows.length===ref.count,"PART_INVALID");
   result[ref.section].push(...part.rows);
  }
  check(allowed.every(k=>result[k].length===m.counts[k])&&result.canvas.length===1,"ARCHIVE_COUNT_MISMATCH");noSecrets(result);
  return {project_id:p,revision,sections:result,manifest_sha256:manifest.sha256,verified:true};
 }
 async function restoreCopy(input){
  check(restore&&typeof restore.createIsolatedCopy==="function"&&typeof restore.readCopy==="function","RESTORE_PORT_REQUIRED");
  const p=id(input.project_id),target=id(input.target_project_id),request=id(input.request_id);check(p!==target,"RESTORE_OVERWRITE_FORBIDDEN");
  const recovered=await recover(input);
  const expected=await digest(stable(recovered.sections));
  const receipt=await restore.createIsolatedCopy({source_project_id:p,target_project_id:target,source_revision:input.revision,request_id:request,sections:recovered.sections,source_sha256:expected,owner_id:ownerId});
  check(receipt?.target_project_id===target&&receipt.owner_id===ownerId,"RESTORE_RECEIPT_UNVERIFIED");
  // Port verifies imported content + remapped identifiers + original blob availability against the source.
  const verified=await restore.readCopy({target_project_id:target,source_project_id:p,source_sha256:expected,owner_id:ownerId});
  check(verified?.verified===true&&verified.owner_id===ownerId&&verified.target_project_id===target&&verified.source_sha256===expected&&verified.originals_verified===true,"RESTORE_READBACK_UNVERIFIED");
  return {source_project_id:p,target_project_id:target,source_revision:input.revision,verified:true,originals_verified:true};
 }
 function capacityPlan({bytes_used,bytes_limit,receipt_count,receipt_limit}){
  check([bytes_used,bytes_limit,receipt_count,receipt_limit].every(Number.isSafeInteger)&&bytes_used>=0&&receipt_count>=0&&bytes_limit>0&&receipt_limit>0,"INVALID_CAPACITY");
  const ratio=Math.max(bytes_used/bytes_limit,receipt_count/receipt_limit);
  return {ratio,level:ratio>=1?"full":ratio>=.9?"critical":ratio>=.75?"warning":"normal",action:ratio>=.9?"verify_backup_then_partition_or_new_canvas":ratio>=.75?"prepare_verified_backup":"none",delete_allowed:false};
 }
 return {backup,recover,restoreCopy,capacityPlan};
}
export {createArchiveService};

