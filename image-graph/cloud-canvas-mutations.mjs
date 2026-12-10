// P1 candidate: pure canvas mutation only. Not an API, auth layer or storage transaction.
// Caller must load owner-scoped state, perform atomic revision CAS and request_id receipt persistence,
// enforce authorization and set updated_at. No image bytes are transferred by this module.
export function applyCanvasBatch(project,input){
 const fail=code=>{throw Object.assign(new Error(code),{code})};
 const id=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,200}$/.test(x)&&!["__proto__","constructor","prototype"].includes(x);
 const str=x=>typeof x==="string"&&x.length<=16000;
 const coord=x=>typeof x==="number"&&Number.isFinite(x)&&Math.abs(x)<=100000;
 const roles=["identity","scene","pose","composition","style","continuity"];
 const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
 const keys=(o,a)=>{if(!o||typeof o!=="object"||Array.isArray(o)||Object.keys(o).some(k=>!a.includes(k)))fail("INVALID_FIELDS")};
 if(!project||!id(project.id)||!Number.isSafeInteger(project.revision)||project.revision<0||project.revision>=Number.MAX_SAFE_INTEGER||!Array.isArray(project.nodes)||!Array.isArray(project.edges)||!Array.isArray(project.versions))fail("INVALID_PROJECT");
 keys(input,["project_id","expected_revision","operations"]);
 if(input.project_id!==project.id)fail("PROJECT_MISMATCH");
 if(input.expected_revision!==project.revision)fail("REVISION_CONFLICT");
 if(!Array.isArray(input.operations)||!input.operations.length||input.operations.length>100)fail("INVALID_BATCH");
 const p=JSON.parse(JSON.stringify(project)),node=i=>p.nodes.find(n=>n.id===i),edge=i=>p.edges.find(e=>e.id===i),version=i=>p.versions.find(v=>v.id===i);
 const fields=["role","subject","include","exclude","priority","enabled"];
 function validEdge(e){if(!roles.includes(e.role)||!str(e.subject)||!str(e.include)||!str(e.exclude)||!["required","preferred"].includes(e.priority)||typeof e.enabled!=="boolean")fail("INVALID_EDGE")}
 for(const op of input.operations){
  if(!op||typeof op.type!=="string")fail("INVALID_OPERATION");
  switch(op.type){
   case "node.add":keys(op,["type","id","versionId","x","y"]);if(!id(op.id)||op.id==="generation"||node(op.id)||!version(op.versionId)||!coord(op.x)||!coord(op.y)||p.nodes.length>=40)fail("INVALID_NODE");p.nodes.push({id:op.id,versionId:op.versionId,x:op.x,y:op.y});break;
   case "node.clone":{keys(op,["type","id","source_id","x","y"]);const source=node(op.source_id);if(!source||source.id==="generation"||!id(op.id)||op.id==="generation"||node(op.id)||!coord(op.x)||!coord(op.y)||p.nodes.length>=40)fail("INVALID_NODE");p.nodes.push({...source,id:op.id,x:op.x,y:op.y});break;}
   case "node.move":keys(op,["type","id","x","y"]);if(!node(op.id)||!coord(op.x)||!coord(op.y))fail("INVALID_NODE");Object.assign(node(op.id),{x:op.x,y:op.y});break;
   case "node.set_version":keys(op,["type","id","versionId"]);if(op.id==="generation"||!node(op.id)||!version(op.versionId))fail("INVALID_NODE");node(op.id).versionId=op.versionId;break;
   case "node.remove":keys(op,["type","id"]);if(op.id==="generation"||!node(op.id))fail("INVALID_NODE");p.nodes=p.nodes.filter(n=>n.id!==op.id);p.edges=p.edges.filter(e=>e.from!==op.id&&e.to!==op.id);break;
   case "edge.add":{keys(op,["type","id","from",...fields]);if(!id(op.id)||edge(op.id)||op.from==="generation"||!node(op.from)||!node("generation")||p.edges.length>=100)fail("INVALID_EDGE");const e={id:op.id,from:op.from,to:"generation"};for(const k of fields)e[k]=op[k];validEdge(e);p.edges.push(e);break}
   case "edge.update":{keys(op,["type","id",...fields]);const e=edge(op.id);if(!e)fail("INVALID_EDGE");for(const k of fields)if(own(op,k))e[k]=op[k];validEdge(e);break}
   case "edge.remove":keys(op,["type","id"]);if(!edge(op.id))fail("INVALID_EDGE");p.edges=p.edges.filter(e=>e.id!==op.id);break;
   case "generation.update":keys(op,["type","shot","instruction","preserve","changes","ratio"]);for(const k of ["shot","instruction","preserve","changes"])if(own(op,k)){if(!str(op[k]))fail("INVALID_TEXT");p[k]=op[k]}if(own(op,"ratio")){if(!["16:9","9:16","1:1","4:3","3:4"].includes(op.ratio))fail("INVALID_RATIO");p.ratio=op.ratio}break;
   default:fail("UNKNOWN_OPERATION");
  }
 }
 p.revision++;return p;
}
