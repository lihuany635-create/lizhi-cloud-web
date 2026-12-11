export class MemoryBucket{
 constructor(){this.values=new Map();this.sequence=0}
 async put(key,value,options={}){
  const old=this.values.get(key),condition=options.onlyIf;
  if(condition?.etagDoesNotMatch==='*'&&old)return null;
  if(condition?.etagMatches&&old?.etag!==condition.etagMatches)return null;
  const data=typeof value==='string'?new TextEncoder().encode(value):new Uint8Array(value);
  const entry={data,options,etag:String(++this.sequence)};this.values.set(key,entry);return {key,etag:entry.etag};
 }
 async head(key){const v=this.values.get(key);return v?{key,etag:v.etag,size:v.data.length,httpMetadata:v.options.httpMetadata,customMetadata:v.options.customMetadata}:null}
 async get(key){const v=this.values.get(key);return v?{...await this.head(key),body:new Blob([v.data]).stream(),async json(){return JSON.parse(new TextDecoder().decode(v.data))},async arrayBuffer(){return v.data.slice().buffer}}:null}
 async list({prefix,limit=100,cursor=0}){const keys=[...this.values.keys()].filter(k=>k.startsWith(prefix)).sort(),start=Number(cursor)||0,end=start+limit;return {objects:await Promise.all(keys.slice(start,end).map(k=>this.head(k))),truncated:end<keys.length,cursor:String(end)}}
}
