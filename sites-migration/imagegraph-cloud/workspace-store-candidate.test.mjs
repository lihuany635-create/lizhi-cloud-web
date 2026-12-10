import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as core from './workspace-index-candidate.mjs';
import {createWorkspaceStore} from './workspace-store-candidate.mjs';
function memoryStore(){const rows=new Map();let seq=0;return {rows,async get(k){return rows.get(k)||null},async putImmutable(k,value){if(!rows.has(k))rows.set(k,{value,etag:String(++seq)})},async compareAndSet(k,etag,value){if((rows.get(k)?.etag??null)!==etag)return false;rows.set(k,{value,etag:String(++seq)});return true}}}
async function runStoreTests(createWorkspaceStore,core,sha256){
 const uid=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"),h="a".repeat(64),store=memoryStore(),ownerId="fixture-owner",w=uid(1),c=uid(2),p=uid(3),job=uid(4),run=uid(5),candidate=uid(6);
 const trusted={project:async q=>({...q,verified:true}),asset:async q=>({...q,sha256:h,verified:true}),run:async q=>({...q,spec_hash:h,verified:true}),candidate:async q=>({...q,sha256:h,verified:true}),drive:async q=>({...q,sha256:h,private_warehouse:true,link_verified:true,verified:true}),backup:async q=>({...q,sha256:h,private_warehouse:true,snapshot_verified:true,verified:true})};
 const build=(evidence=trusted,owner=ownerId)=>createWorkspaceStore({store,sha256,ownerId:owner,core,evidence});
 let api=build(),rev=0,n=10000,passed=[];
 const yes=(name,x)=>{if(!x)throw Error(name);passed.push(name)};
 async function rejects(name,fn,code){try{await fn();throw Error("not rejected")}catch(e){yes(name,e.code===code)}}
 const input=ops=>({workspace_id:w,request_id:uid(n++),expected_revision:rev,operations:ops});
 async function write(ops){const a=input(ops),r=await api.mutate(a);rev=r.revision;return a}
 const create={workspace_id:w,name:"fixture",request_id:uid(99)};await api.create(create);yes("create replay",(await api.create(create)).replayed);
 let a=await write([{type:"canvas.register",id:c,project_id:p,episode:"EP01",scene:"S01",name:"canvas"}]);yes("receipt replay",(await api.mutate(a)).replayed);
 await rejects("changed payload",()=>api.mutate({...a,operations:[{type:"canvas.archive",id:c,archived:true}]}),"REQUEST_ID_CONFLICT");
 await rejects("cross owner read",()=>build(trusted,"other-owner").getSummary(w),"WORKSPACE_NOT_FOUND");
 await rejects("missing trusted reader",()=>build({}).mutate(input([{type:"canvas.register",id:uid(20),project_id:uid(21),episode:"EP01",scene:"S02",name:"other"}])),"EVIDENCE_READER_REQUIRED");
 await write([{type:"asset.register",id:uid(7),source_canvas_id:c,version_id:uid(8),sha256:h,name:"shared",kind:"scene"},{type:"job.enqueue",id:job,canvas_id:c,shot:"C01"}]);
 await write([{type:"job.prepare",id:job,run_id:run,spec_hash:h}]);
 await write([{type:"job.returned",id:job,run_id:run,spec_hash:h,candidate_id:candidate,sha256:h},{type:"job.block",id:job,error:"DRIVE_404"}]);
 api=build();await write([{type:"job.resume",id:job}]);yes("restart resume existing candidate",(await api.nextAction(w)).action==="reconcile_drive_before_upload");
 const saved={type:"job.saved",id:job,candidate_id:candidate,sha256:h,drive_file_id:"private-file"};
 await rejects("wrong Drive SHA",()=>build({...trusted,drive:async q=>({...q,verified:true,sha256:"b".repeat(64),private_warehouse:true,link_verified:true})}).mutate(input([saved])),"EVIDENCE_MISMATCH");
 await write([saved,{type:"job.completed",id:job},{type:"backup.record",canvas_id:c,revision:3,sha256:h,drive_file_id:"private-backup"}]);
 yes("verified backup indexed",(await api.getPage({workspace_id:w,collection:"backups"})).items.length===1);
 for(let batch=0;batch<5;batch++){await write(Array.from({length:100},(_,i)=>({type:"job.enqueue",id:uid(1000+batch*100+i),canvas_id:c,shot:"shot"+(batch*100+i)})))}
 const summary=await api.getSummary(w);yes("501 jobs indexed",summary.counts.jobs===501);
 const page=await api.getPage({workspace_id:w,collection:"jobs",page:0});yes("bounded first page",page.items.length===64&&page.next_page===1);
 const last=await api.getPage({workspace_id:w,collection:"jobs",page:7,expected_revision:rev});yes("last page",last.items.length===53&&last.next_page===null);
 await rejects("stale paging",()=>api.getPage({workspace_id:w,collection:"jobs",page:0,expected_revision:rev-1}),"REVISION_CONFLICT");
 const before=await api.getSummary(w);const requests=[1,2].map(i=>input([{type:"job.enqueue",id:uid(3000+i),canvas_id:c,shot:"race"+i}]));const race=await Promise.allSettled(requests.map(x=>api.mutate(x)));yes("CAS one winner",race.filter(x=>x.status==="fulfilled").length===1);rev=(await api.getSummary(w)).revision;
 yes("root excludes entire job data",(await api.getSummary(w)).manifest_bytes<16000);
 const root=[...store.rows].find(([k])=>k.endsWith("/root.json"));const rootObj=JSON.parse(root[1].value),target=rootObj.collections.jobs[0].sha256,seg=[...store.rows].find(([k])=>k.endsWith("/segments/"+target+".json"));store.rows.set(seg[0],{...seg[1],value:"[]"});
 await rejects("corrupted segment fails closed",()=>api.getPage({workspace_id:w,collection:"jobs",page:0}),"SEGMENT_INTEGRITY_FAILED");
 return {passed,summary,manifest_before_race:before.manifest_bytes,storage_objects:store.rows.size};
}
test('workspace persistence, CAS, trusted evidence, restart and 501-job paging',async()=>{const result=await runStoreTests(createWorkspaceStore,core,s=>createHash('sha256').update(s).digest('hex'));assert.equal(result.passed.length,15);console.log(JSON.stringify(result));});
