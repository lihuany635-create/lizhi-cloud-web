import {hash,stable} from '../public/workbench/core.mjs';
export const storageError=(code,status=409,detail={})=>Object.assign(Error(code),{code,status,detail});
export function ensure(value,code,status=409,detail){if(!value)throw storageError(code,status,detail)}
export function createSegmentStore(bucket,{prefix}){
 const cache=new Map(),stats={reads:0,writes:0,bytes_read:0,bytes_written:0};
 const body=async o=>typeof o.text==='function'?o.text():JSON.stringify(await o.json());
 async function read(ref){ensure(/^[a-f0-9]{64}$/.test(ref||''),'SEGMENT_REFERENCE_INVALID');if(cache.has(ref))return cache.get(ref);const o=await bucket.get(prefix+'segments/'+ref+'.json');stats.reads++;ensure(o,'SEGMENT_MISSING');const text=await body(o);stats.bytes_read+=new TextEncoder().encode(text).length;ensure(await hash(text)===ref,'SEGMENT_INTEGRITY_FAILED');const value=JSON.parse(text);cache.set(ref,value);return value;}
 async function put(value){const text=stable(value),bytes=new TextEncoder().encode(text).length;ensure(bytes<=262144,'SEGMENT_CAPACITY',413);const ref=await hash(text);if(cache.has(ref))return ref;await bucket.put(prefix+'segments/'+ref+'.json',text,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});stats.writes++;stats.bytes_written+=bytes;const o=await bucket.get(prefix+'segments/'+ref+'.json');ensure(o&&await hash(await body(o))===ref,'SEGMENT_WRITE_UNVERIFIED');cache.set(ref,JSON.parse(text));return ref;}
 async function node(ref){const n=ref?await read(ref):{kind:'leaf',entries:[]};ensure(n.kind==='leaf'&&Array.isArray(n.entries)||n.kind==='branch'&&Array.isArray(n.children),'TREE_INVALID');return n;}
 async function descriptor(n){return {ref:await put(n),max:n.kind==='leaf'?n.entries.at(-1)?.k:n.children.at(-1)?.max,count:n.kind==='leaf'?n.entries.length:n.children.reduce((a,c)=>a+c.count,0)}}
 async function get(ref,key){let n=await node(ref);while(n.kind==='branch'){const c=n.children.find(c=>key<=c.max)||n.children.at(-1);if(!c)return null;n=await node(c.ref)}return n.entries.find(e=>e.k===key)?.v??null;}
 async function batch(ref,changes){
  const merged=new Map();for(const c of changes){ensure(typeof c.key==='string'&&c.key.length>0&&c.key.length<=500,'INDEX_KEY_INVALID',400);merged.set(c.key,c.value)}const pending=[...merged].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>({k,v}));if(!pending.length)return ref;
  async function bulk(r,edits){const n=await node(r);if(n.kind==='leaf'){const entries=new Map(n.entries.map(e=>[e.k,e.v]));for(const e of edits)if(e.v===null)entries.delete(e.k);else entries.set(e.k,e.v);const sorted=[...entries].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>({k,v})),parts=[];let page=[];for(const e of sorted){const trial=[...page,e];if(page.length&&(trial.length>64||new TextEncoder().encode(stable({kind:'leaf',entries:trial})).length>262144)){parts.push(await descriptor({kind:'leaf',entries:page}));page=[];}page.push(e);}if(page.length)parts.push(await descriptor({kind:'leaf',entries:page}));return parts;}
   const children=[];let index=0;for(let i=0;i<n.children.length;i++){const c=n.children[i],start=index;while(index<edits.length&&(i===n.children.length-1||edits[index].k<=c.max))index++;if(index===start)children.push(c);else children.push(...await bulk(c.ref,edits.slice(start,index)));}const parts=[];for(let i=0;i<children.length;i+=32)parts.push(await descriptor({kind:'branch',children:children.slice(i,i+32)}));return parts;}
  let parts=await bulk(ref,pending);if(!parts.length)return null;while(parts.length>1){const next=[];for(let i=0;i<parts.length;i+=32)next.push(await descriptor({kind:'branch',children:parts.slice(i,i+32)}));parts=next}return parts[0].ref;
 }
 const set=(ref,key,value)=>batch(ref,[{key,value}]);
 async function page(ref,{after='',prefix:filter='',limit=64,direction='asc'}={}){
  ensure(Number.isSafeInteger(limit)&&limit>0&&limit<=64,'PAGE_LIMIT',400);ensure(['asc','desc'].includes(direction),'INVALID_DIRECTION',400);const found=[],upper=filter+'\uffff';
  async function walk(r){if(!r||found.length>limit)return;const n=await node(r);if(n.kind==='leaf'){for(const e of direction==='desc'?[...n.entries].reverse():n.entries){if((direction==='desc'?(!after||e.k<after):e.k>after)&&(!filter||e.k.startsWith(filter)))found.push(e);if(found.length>limit)return;}return;}
   const indices=n.children.map((_,i)=>i);if(direction==='desc')indices.reverse();for(const i of indices){const c=n.children[i],lower=n.children[i-1]?.max;if(direction==='asc'&&c.max<=after||direction==='desc'&&after&&lower&&lower>=after||filter&&(c.max<filter||lower&&lower>upper))continue;await walk(c.ref);if(found.length>limit)return;}}
  await walk(ref);const entries=found.slice(0,limit);return {entries,next:found.length>limit?entries.at(-1).k:null};
 }
 async function all(ref){const rows=[];let after='';do{const p=await page(ref,{after});rows.push(...p.entries);after=p.next}while(after);return rows;}
 async function manifest(key){const o=await bucket.get(key);stats.reads++;if(!o)return null;const text=await body(o);stats.bytes_read+=new TextEncoder().encode(text).length;return {value:JSON.parse(text),etag:o.etag};}
 async function cas(key,etag,value,metadata={}){const text=stable(value);ensure(new TextEncoder().encode(text).length<=262144,'MANIFEST_CAPACITY',413);const result=await bucket.put(key,text,{onlyIf:etag?{etagMatches:etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'},customMetadata:metadata});stats.writes++;stats.bytes_written+=new TextEncoder().encode(text).length;return result;}
 return {read,put,get,set,batch,page,all,manifest,cas,stats};
}
