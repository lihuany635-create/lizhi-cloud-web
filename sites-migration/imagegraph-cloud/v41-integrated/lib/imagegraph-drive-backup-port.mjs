import {hash} from '../public/workbench/core.mjs';
import {createSegmentStore,ensure} from './imagegraph-segments.mjs';
export async function createDriveBackupPort(bucket,{ownerId,drive}){
 if(!drive?.backupWriteEnabled)return null;const prefix='image-graph/drive-backup-leases/'+await hash(ownerId)+'/',tree=createSegmentStore(bucket,{prefix}),key=async name=>prefix+'roots/'+await hash(name)+'.json';
 async function reserve({key:name,request_id}){const k=await key(name),old=await tree.manifest(k);if(old)return {owned:false,uncertain:true,phase:old.value.phase};const written=await tree.cas(k,null,{key:name,request_id,phase:'reserved',at:new Date().toISOString()});return {owned:!!written,uncertain:!written};}
 async function record({key:name,request_id,file_id}){const k=await key(name),old=await tree.manifest(k);ensure(old?.value.request_id===request_id,'UPLOAD_LEASE_CONFLICT');ensure(await tree.cas(k,old.etag,{...old.value,phase:file_id?'committed':'uncertain',file_id:file_id||null}),'UPLOAD_LEASE_CONFLICT');}
 const find=async({key:name})=>(await drive.searchPrivateName(name)).map(v=>({file_id:v.id}));
 const read=async({file_id})=>{const r=await drive.readPrivateFile(file_id);return {file_id,data:r.data,mime:r.metadata.mimeType,key:r.metadata.name,owner_id:ownerId,root_id:drive.rootId,private:true}};
 const readText=async({file_id})=>{const r=await drive.readPrivateFile(file_id,1048576);ensure(r.metadata.mimeType==='application/json','ARCHIVE_MIME_INVALID');return {file_id,text:new TextDecoder().decode(r.data),key:r.metadata.name,owner_id:ownerId,private_warehouse:true}};
 const put=async({key:name,data,mime})=>({file_id:await drive.writePrivateFile(name,data,mime)});
 async function putText({key:name,text}){const existing=await find({key:name});if(existing.length)return existing[0];const request_id=crypto.randomUUID(),lease=await reserve({key:name,request_id});ensure(lease.owned,'UPLOAD_RECONCILIATION_REQUIRED');try{const file_id=await drive.writePrivateFile(name,new TextEncoder().encode(text),'application/json');await record({key:name,request_id,file_id});return {file_id}}catch(e){await record({key:name,request_id});throw e;}}
 return {rootId:drive.rootId,find,reserve,record,markUnknown:record,put,read,findText:find,putText,readText};
}
