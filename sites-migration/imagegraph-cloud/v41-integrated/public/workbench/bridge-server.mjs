import {BRIDGE_CHANNEL,bridgeTarget,validateBridgeRequest} from './bridge-protocol.mjs?v=36';
export function createBridgeServer({scope=window,fetcher=(...args)=>fetch(...args),getStore}){
 const params=new URL(scope.location.href).searchParams,{origin,nonce}=bridgeTarget(params.get('client_origin'),params.get('nonce'));let allowed=false;const listeners=new Set();
 if(!scope.opener)throw Error('沒有雲端庫連接視窗，請回立之雲端庫重新按連接');
 const send=value=>scope.opener.postMessage({channel:BRIDGE_CHANNEL,nonce,...value},origin);
 async function execute(request){
  const r=validateBridgeRequest(request);
  if(r.action==='list_projects')return {projects:await (await getStore()).list()};
  if(r.action==='export_project'){
   const p=await (await getStore()).get(r.project_id);if(!p)throw Error('找不到原入口的專案');
   // Only project values cross origins. Native handles and all settings stay here.
   return {project:p};
  }
  const response=await fetcher(r.path,{method:r.method,headers:r.contentType?{'Content-Type':r.contentType}:{},body:r.body,credentials:'same-origin',cache:'no-store',redirect:'error'});
  const body=await response.arrayBuffer();if(body.byteLength>11*1024*1024)throw Error('交接回應過大');
  return {status:response.status,headers:{'Content-Type':response.headers.get('Content-Type')||'application/octet-stream',...(response.headers.has('X-Image-SHA256')?{'X-Image-SHA256':response.headers.get('X-Image-SHA256')}:{}) ,...(r.method==='HEAD'&&response.headers.has('Content-Length')?{'Content-Length':response.headers.get('Content-Length')}:{})},body};
 }
 scope.addEventListener('message',async event=>{
  const m=event.data;if(event.origin!==origin||event.source!==scope.opener||m?.channel!==BRIDGE_CHANNEL||m.nonce!==nonce)return;
  if(m.type==='disconnect'){allowed=false;for(const fn of listeners)fn('disconnected');send({type:'closed'});return}
  if(!allowed)return;
  if(m.type==='hello'){send({type:'ready'});return}
  if(m.type==='accepted'){for(const fn of listeners)fn('connected');return}
  if(m.type!=='request')return;
  try{send({type:'response',id:m.id,result:await execute(m)})}catch(e){send({type:'response',id:m.id,error:String(e.message||'交接失敗').slice(0,300),status:e.status})}
 });
 return {allow(){allowed=true;send({type:'ready'})},disconnect(){allowed=false;for(const fn of listeners)fn('disconnected');send({type:'closed'})},subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn)}};
}
