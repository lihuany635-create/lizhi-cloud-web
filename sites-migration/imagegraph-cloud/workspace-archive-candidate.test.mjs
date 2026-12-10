import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createArchiveService} from './workspace-archive-candidate.mjs';
async function runArchiveTests(createArchiveService,sha256){
 const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"),ownerId="owner-a",project_id=id(1),expected_revision=18,files=new Map(),copies=new Map();let seq=0,failAfterPut=true,readBad=false;
 const sections={canvas:[{name:"測試",nodes:[]}],assets:[{id:id(9),sha256:"a".repeat(64)}],versions:[],runs:Array.from({length:501},(_,i)=>({id:id(100+i),note:"測試任務"+i,status:"completed",sha256:"a".repeat(64)})),receipts:[{request_id:id(999)}],audit:[],history:[{revision:17}],folders:[]};
 const archive={async find(q){return [...files.values()].filter(x=>x.owner_id===q.owner_id&&x.key===q.key).map(x=>({file_id:x.file_id}))},async put(q){const file_id="file-"+(++seq);files.set(file_id,{...q,file_id,private_warehouse:true});if(failAfterPut){failAfterPut=false;throw Object.assign(Error("lost response"),{code:"NETWORK_UNKNOWN"})}return {file_id}},async read(q){return files.get(q.file_id)}};
 const source={async readSnapshot(q){return {...q,verified:true,revision:q.expected_revision,sections}}};
 const restore={async createIsolatedCopy(q){copies.set(q.target_project_id,q);return q},async readCopy(q){const copy=copies.get(q.target_project_id);return {...q,verified:!!copy&&copy.source_sha256===q.source_sha256,originals_verified:!readBad}}};
 const service=createArchiveService({archive,source,restore,ownerId,sha256,maxPartBytes:4096});
 const passed=[],yes=(name,v)=>{if(!v)throw Error(name);passed.push(name)};
 async function rejects(name,fn,code){try{await fn();throw Error("not rejected")}catch(e){yes(name,e.code===code)}}
 const input={project_id,expected_revision};
 await rejects("uncertain upload stops",()=>service.backup(input),"NETWORK_UNKNOWN");
 const done=await service.backup(input);yes("retry reuses uploaded part",files.size===done.parts+1);
 const again=await service.backup(input);yes("backup replay no duplicate",again.manifest.file_id===done.manifest.file_id&&files.size===done.parts+1);
 const rec={project_id,revision:18,manifest:done.manifest};const restored=await service.recover(rec);
 yes("501 records recovered",restored.sections.runs.length===501&&restored.sections.runs[500].id===sections.runs[500].id);
 yes("parts actually split",done.parts>10);
 const other=createArchiveService({archive,source,restore,ownerId:"owner-b",sha256,maxPartBytes:4096});
 await rejects("cross-owner restore denied",()=>other.recover(rec),"MANIFEST_SCOPE_MISMATCH");
 await rejects("source overwrite refused",()=>service.restoreCopy({...rec,target_project_id:project_id,request_id:id(800)}),"RESTORE_OVERWRITE_FORBIDDEN");
 yes("isolated copy verified",(await service.restoreCopy({...rec,target_project_id:id(2),request_id:id(801)})).verified);
 readBad=true;await rejects("missing original denied",()=>service.restoreCopy({...rec,target_project_id:id(3),request_id:id(802)}),"RESTORE_READBACK_UNVERIFIED");
 const first=[...files.values()].find(x=>x.key.includes("/runs-"));const old=first.text;first.text="{}";
 await rejects("tamper detected",()=>service.recover(rec),"ARCHIVE_HASH_MISMATCH");first.text=old;
 sections.canvas[0].access_token="secret-fixture";await rejects("secret metadata refused",()=>service.backup(input),"SECRET_OR_INLINE_IMAGE");delete sections.canvas[0].access_token;
 yes("capacity warning",service.capacityPlan({bytes_used:80,bytes_limit:100,receipt_count:1,receipt_limit:100}).level==="warning");
 yes("capacity critical refuses automatic deletion",service.capacityPlan({bytes_used:91,bytes_limit:100,receipt_count:1,receipt_limit:100}).delete_allowed===false);
 return {passed,parts:done.parts,manifest_bytes:done.manifest.bytes,files:files.size,records:501};
}
test('segmented archive, uncertain upload, restore and integrity',async()=>{const r=await runArchiveTests(createArchiveService,s=>createHash('sha256').update(s).digest('hex'));assert.equal(r.passed.length,13);console.log(JSON.stringify(r));});
