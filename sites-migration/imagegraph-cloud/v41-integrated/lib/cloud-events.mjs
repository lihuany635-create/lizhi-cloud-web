import {hash,stable} from '../public/workbench/core.mjs';

export const TASK_EVENT='generation_task.created';
export const EVENT_DEFINITIONS=[{name:TASK_EVENT,description:'使用者在映構按下送到雲端後，新建立的圖片生成任務。可訂閱全部專案或指定 project_id；收到事件後應用讀取工具取得真實任務與參考圖。',delivery:['webhook'],inputSchema:{type:'object',properties:{project_id:{type:'string',description:'選填；只接收此專案的新任務。省略時接收此私人映構網站全部專案。'}},additionalProperties:false},payloadSchema:{type:'object',properties:{task_id:{type:'string'},project_id:{type:'string'},shot_id:{type:'string'},spec_hash:{type:'string'}},required:['task_id','project_id','shot_id','spec_hash'],additionalProperties:false}}];
const ROOT='image-graph/v1/events/',SUBS=ROOT+'subscriptions/',QUEUE=ROOT+'deliveries/';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export class EventError extends Error{constructor(message,code=-32602,reason){super(message);this.code=code;this.reason=reason}}
const reject=(bad,message,code,reason)=>{if(bad)throw new EventError(message,code,reason)};
const b64=data=>btoa(String.fromCharCode(...data));
export function callbackURL(value){
 let u;try{u=new URL(value)}catch{throw new EventError('回呼網址無效')}
 // Deliberately restrict delivery to platform-controlled HTTPS hosts rather
 // than allowing arbitrary public URLs or user-selected destinations.
 const trusted=['chatgpt.com','api.openai.com'].includes(u.hostname)||u.hostname.endsWith('.chatgpt.com')||u.hostname.endsWith('.openai.com');
 reject(u.protocol!=='https:'||!trusted||!!u.username||!!u.password||!!u.hash||!!u.port,'只接受 ChatGPT 官方 HTTPS 回呼網址');
 return u.href;
}
function signingKey(secret){
 reject(typeof secret!=='string'||!secret.startsWith('whsec_'),'回呼簽章金鑰無效');
 let raw;try{const encoded=secret.slice(6);reject(encoded.length>88||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded),'回呼簽章金鑰無效');raw=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))}catch{throw new EventError('回呼簽章金鑰無效')}
 reject(raw.length<24||raw.length>64,'回呼簽章金鑰須為 24～64 bytes');return raw;
}
export async function webhookSignature(secret,id,timestamp,body){const key=await crypto.subtle.importKey('raw',signingKey(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return 'v1,'+b64(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(id+'.'+timestamp+'.'+body))))}
function filters(value={}){reject(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>k!=='project_id'),'事件篩選條件無效');if(value.project_id!==undefined)reject(typeof value.project_id!=='string'||!UUID.test(value.project_id),'專案識別碼無效');return value.project_id?{project_id:value.project_id}:{}}
function identity(value){reject(typeof value!=='string'||!value||value.length>256,'事件訂閱需要已驗證的使用者',-32001);return value}
const constantEqual=(a,b)=>{if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0};
export function createEventService(bucket,{fetchImpl=fetch,now=()=>Date.now(),sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const read=async key=>{const o=await bucket.get(key);return o?o.json():null};
 const write=(key,value,options={})=>bucket.put(key,JSON.stringify(value),{httpMetadata:{contentType:'application/json'},...options});
 async function subscriptions(){const result=await bucket.list({prefix:SUBS,limit:1000}),rows=[];for(const item of result.objects){const row=await read(item.key);if(row?.active&&Date.parse(row.expires_at)>now())rows.push(row)}return rows}
 async function signedPost(sub,eventId,body){
  const timestamp=String(Math.floor(now()/1000)),signatures=[await webhookSignature(sub.secret,eventId,timestamp,body)];
  if(sub.old_secret&&Date.parse(sub.rotation_until)>now())signatures.push(await webhookSignature(sub.old_secret,eventId,timestamp,body));
  // Workers supports manual redirects; never forward signed requests to a Location.
  return fetchImpl(callbackURL(sub.url),{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json','webhook-id':eventId,'webhook-timestamp':timestamp,'webhook-signature':signatures.join(' '),'X-MCP-Subscription-Id':sub.id},body});
 }
 async function subscribe(params,principal){
  principal=identity(principal);reject(params?.name!==TASK_EVENT,'不支援的事件');
  const args=filters(params.arguments??{});reject(params.delivery?.mode!=='webhook','只支援 webhook 通知');
  const url=callbackURL(params.delivery.url),secret=params.delivery.secret;signingKey(secret);
  reject(params.ttlMs!==undefined&&params.ttlMs!==null&&(!Number.isInteger(params.ttlMs)||params.ttlMs<1000),'訂閱期限無效');
  const id='sub_'+await hash(stable({principal,url,name:params.name,arguments:args})),old=await read(SUBS+id+'.json');
  reject(!old&&(await subscriptions()).length>=16,'此私人網站最多 16 個有效事件訂閱');
  const expires_at=new Date(now()+Math.min(params.ttlMs??86400000,7*86400000)).toISOString();
  const sub={id,principal,name:TASK_EVENT,arguments:args,url,secret,expires_at,active:true,verified_at:new Date(now()).toISOString()};
  if(old?.active&&old.secret!==secret){sub.old_secret=old.secret;sub.rotation_until=new Date(now()+300000).toISOString()}
  const cached=old?.active&&old.secret===secret&&now()-Date.parse(old.verified_at)<3600000;
  if(!cached){
   const challenge=crypto.randomUUID(),body=JSON.stringify({type:'verification',challenge});let response;
   try{response=await signedPost(sub,'verification_'+crypto.randomUUID(),body)}catch(cause){const isTimeout=['TimeoutError','AbortError'].includes(cause?.name),error=new EventError('回呼驗證連線失敗',-32015,isTimeout?'timeout':'network_error');error.detail={name:String(cause?.name||'Error').slice(0,80),message:String(cause?.message||'').replaceAll(sub.url,'[callback]').replaceAll(sub.secret,'[secret]').replace(/https?:\/\/[^\s"']+/g,'[url]').slice(0,300)};throw error}
   let result;try{const value=await response.text();if(value.length<=4096)result=JSON.parse(value)}catch{}
   reject(!response.ok||!constantEqual(result?.challenge,challenge),'回呼驗證失敗',-32015,'challenge_failed');
  }else sub.verified_at=old.verified_at;
  await write(SUBS+id+'.json',sub);return {id,refreshBefore:expires_at,cursor:null,truncated:false};
 }
 async function unsubscribe(params,principal){
  principal=identity(principal);reject(params?.name!==TASK_EVENT,'不支援的事件');const args=filters(params.arguments??{});
  reject(params.delivery?.mode!=='webhook','只支援 webhook 通知');const url=callbackURL(params.delivery.url);
  const id='sub_'+await hash(stable({principal,url,name:params.name,arguments:args})),old=await read(SUBS+id+'.json');
  if(old){old.active=false;old.secret='';delete old.old_secret;delete old.rotation_until;await write(SUBS+id+'.json',old)}return {};
 }
 async function deliver(row){
  if(row.status==='delivered'||row.status==='terminal')return row;
  const sub=await read(SUBS+row.subscription_id+'.json');
  if(!sub?.active||Date.parse(sub.expires_at)<=now()){row.status='terminal';row.reason='subscription_inactive';await write(QUEUE+row.id+'.json',row);return row}
  for(let attempt=0;attempt<2;attempt++){
   row.attempts++;let status=0;
   try{const response=await signedPost(sub,row.event.eventId,JSON.stringify(row.event));status=response.status;await response.body?.cancel()}catch{}
   row.last_attempt_at=new Date(now()).toISOString();row.http_status=status;
   if(status>=200&&status<300){row.status='delivered';row.delivered_at=row.last_attempt_at}
   else if(status===410||status===413||(status>=400&&status<500&&![408,429].includes(status))){row.status='terminal';row.reason='callback_rejected'}
   await write(QUEUE+row.id+'.json',row);
   if(row.status!=='pending')break;if(attempt===0)await sleep(1000);
  }
  return row;
 }
 async function emitTaskCreated(task){
  const matches=(await subscriptions()).filter(s=>!s.arguments.project_id||s.arguments.project_id===task.spec.project_id);
  const result=await Promise.allSettled(matches.map(async sub=>{
   const id=await hash(sub.id+':'+task.id),key=QUEUE+id+'.json';let row=await read(key);
   if(!row){row={id,task_id:task.id,subscription_id:sub.id,attempts:0,status:'pending',event:{eventId:'evt_'+id,name:TASK_EVENT,timestamp:task.created_at,data:{task_id:task.id,project_id:task.spec.project_id,shot_id:task.spec.shot_id,spec_hash:task.spec_hash},cursor:null}};await write(key,row,{onlyIf:{etagDoesNotMatch:'*'}});row=await read(key)}
   return deliver(row);
  }));
  return {subscriptions:matches.length,delivered:result.filter(r=>r.status==='fulfilled'&&r.value.status==='delivered').length,pending:result.filter(r=>r.status==='rejected'||r.value.status==='pending').length,failed:result.filter(r=>r.status==='fulfilled'&&r.value.status==='terminal').length};
 }
 async function retryTask(taskId){const result=await bucket.list({prefix:QUEUE,limit:1000});let retried=0;for(const item of result.objects){const row=await read(item.key);if(row?.task_id===taskId&&row.status==='pending'&&row.attempts<10){await deliver(row);retried++}}return {retried}}
 async function status(){return {active_subscriptions:(await subscriptions()).length,event:TASK_EVENT,last_subscription_error:await read(ROOT+'last-subscription-attempt.json')}}
 return {subscribe,unsubscribe,emitTaskCreated,retryTask,status};
}
