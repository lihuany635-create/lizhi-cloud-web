import {hash,stable} from '../public/workbench/core.mjs';
import {createSegmentStore,ensure} from './imagegraph-segments.mjs';
export function createProjectPartitions(bucket,{ownerId}){
 const ownerHash=hash(ownerId),treePromise=ownerHash.then(h=>createSegmentStore(bucket,{prefix:'image-graph/cloud-v2/'+h+'/partitioned/'}));
 const fields=['assets','versions','runs','task_trash','asset_folders'];
 const key=(c,v)=>c==='task_trash'?v.run.id:v.id;
 const descending=c=>['runs','task_trash'].includes(c);
 async function rows(tree,ref){return (await tree.all(ref)).map(e=>e.v)}
 async function project(root,{runId,partial=false}={}){
  const tree=await treePromise,p=structuredClone(await tree.read(root.graph));
  for(const c of fields){if(partial&&['runs','task_trash'].includes(c)){const v=runId?await tree.get(root.collections[c],runId):null;p[c]=v?[v]:[];}
   else if(root.orders?.[c]){const ordered=await tree.all(root.orders[c]);if(descending(c))ordered.reverse();p[c]=await Promise.all(ordered.map(e=>tree.get(root.collections[c],e.v.id)));ensure(p[c].every(Boolean),'COLLECTION_ORDER_INVALID');}
   else p[c]=await rows(tree,root.collections[c]);}
  return p;
 }
 async function hydrate(root,scope={}){
  ensure(root.owner_hash===await ownerHash,'PROJECT_NOT_FOUND',404);const tree=await treePromise,partial=!!scope.operation&&scope.operation!=='project.fork';const p=await project(root,{runId:scope.runId,partial});const receipt=scope.receiptId?await tree.get(root.receipts,scope.receiptId):null;let history=[];
  if(scope.historyRevision!==undefined&&scope.operation==='project.restore'){const k=String(scope.historyRevision).padStart(16,'0'),h=await tree.get(root.history,k);if(h)history=[{revision:h.revision,history_key:k,project:await project(h.root)}];}
  else if(scope.historyFull)history=(await tree.all(root.history)).map(e=>({revision:e.v.revision,history_key:e.k,source_project_id:e.v.source_project_id,project:{updated_at:e.v.updated_at}}));
  return {schema:'imagegraph.cloud.v1',owner_hash:root.owner_hash,project:p,receipts:scope.receiptId?(receipt?[receipt]:[]):scope.historyFull?await rows(tree,root.receipts):[],audit:scope.historyFull?await rows(tree,root.audit):[],history,_partitioned:{root,partial}};
 }
 async function commit({key:rootKey,etag,state,previous,metadata}){
  const tree=await treePromise,prior=previous?._partitioned?.root,root=prior?structuredClone(prior):{schema:'imagegraph.project.partitions.v1',owner_hash:await ownerHash,collections:Object.fromEntries(fields.map(c=>[c,null])),counts:Object.fromEntries(fields.map(c=>[c,0])),receipts:null,audit:null,history:null,receipt_count:0};root.orders??={};root.order_lookup??=null;root.sequence??=0;
  const graph=structuredClone(state.project);for(const c of fields)delete graph[c];root.graph=await tree.put(graph);root.revision=state.project.revision;
  for(const c of fields){const before=new Map((previous?.project[c]||[]).map(v=>[key(c,v),v])),after=new Map(state.project[c].map(v=>[key(c,v),v]));
   // Old candidate manifests remain readable; establish order once from their
   // existing rows before the first mutation using the new order index.
   if(prior&&!prior.orders?.[c]){const existing=await rows(tree,root.collections[c]);if(descending(c))existing.reverse();for(const v of existing){const id=key(c,v),order=String(++root.sequence).padStart(16,'0')+':'+id;root.orders[c]=await tree.set(root.orders[c],order,{id});root.order_lookup=await tree.set(root.order_lookup,c+':'+id,{order});}}
   for(const v of descending(c)?[...state.project[c]].reverse():state.project[c]){const k=key(c,v);if(stable(before.get(k))===stable(v))continue;const existing=await tree.get(root.collections[c],k);root.collections[c]=await tree.set(root.collections[c],k,v);if(!existing){root.counts[c]++;const order=String(++root.sequence).padStart(16,'0')+':'+k;root.orders[c]=await tree.set(root.orders[c],order,{id:k});root.order_lookup=await tree.set(root.order_lookup,c+':'+k,{order});}}
   for(const k of before.keys())if(!after.has(k)){root.collections[c]=await tree.set(root.collections[c],k,null);root.counts[c]--;const lookup=await tree.get(root.order_lookup,c+':'+k);if(lookup)root.orders[c]=await tree.set(root.orders[c],lookup.order,null);root.order_lookup=await tree.set(root.order_lookup,c+':'+k,null);}
  }
  for(const receipt of state.receipts){if(await tree.get(root.receipts,receipt.request_id))continue;root.receipts=await tree.set(root.receipts,receipt.request_id,receipt);root.receipt_count++;}
  for(const a of state.audit)root.audit=await tree.set(root.audit,String(a.revision).padStart(16,'0'),a);
  for(const h of state._restoredHistory||[]){const g=structuredClone(h.project),collections={};for(const c of fields){collections[c]=await tree.batch(null,(g[c]||[]).map(v=>({key:key(c,v),value:v})));delete g[c];}root.history=await tree.set(root.history,'origin:'+h.project.id+':'+String(h.revision).padStart(16,'0'),{revision:h.revision,source_project_id:h.project.id,updated_at:h.project.updated_at,root:{graph:await tree.put(g),collections}});}
  if(prior)root.history=await tree.set(root.history,String(prior.revision).padStart(16,'0'),{revision:prior.revision,updated_at:previous.project.updated_at,root:{graph:prior.graph,collections:prior.collections,...prior.orders?{orders:prior.orders}:{}}});
  metadata.runs=String(root.counts.runs);return tree.cas(rootKey,etag,root,metadata);
 }
 function capacity(state){const r=state._partitioned.root;return {bytes:new TextEncoder().encode(stable(r)).length,max_bytes:262144,receipts:r.receipt_count,max_receipts:null,partitioned:true,counts:r.counts,page_size:64,warning_scope:'manifest',originals_excluded:true};}
 async function page(root,{collection,after='',limit=64,expected_revision,direction='asc'}={}){ensure(root.schema==='imagegraph.project.partitions.v1','LEGACY_PROJECT_USE_EXISTING_READ',409);ensure(root.owner_hash===await ownerHash,'PROJECT_NOT_FOUND',404);if(expected_revision!==undefined)ensure(expected_revision===root.revision,'REVISION_CONFLICT');ensure([...fields,'history','receipts','audit'].includes(collection),'INVALID_COLLECTION',400);const tree=await treePromise,ordered=root.orders?.[collection],p=await tree.page(ordered||root.collections[collection]||root[collection],{after,limit,direction:collection==='runs'&&ordered?'desc':direction});const items=ordered?await Promise.all(p.entries.map(e=>tree.get(root.collections[collection],e.v.id))):p.entries.map(e=>collection==='history'?{revision:e.v.revision,history_key:e.k,updated_at:e.v.updated_at,source_project_id:e.v.source_project_id}:e.v);return {revision:root.revision,collection,items,next_cursor:p.next,total:root.counts[collection]??root.receipt_count};}
 return {hydrate,commit,capacity,page,async exportHistory(root){const t=await treePromise;return Promise.all((await t.all(root.history)).map(async e=>({history_key:e.k,revision:e.v.revision,project:await project(e.v.root)})));}};
}
