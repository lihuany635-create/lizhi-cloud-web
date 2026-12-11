import {APIError,LIMITS,readLimited} from './cloud-tasks.mjs';
import {hash} from '../public/workbench/core.mjs';
import {rasterMime} from '../public/workbench/image-input.mjs';

const fail=(message,status=400,code='file_return')=>Object.assign(new APIError(message,status),{code});
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const fileSchema={type:'object',properties:{download_url:{type:'string'},file_id:{type:'string'},mime_type:{type:'string'},file_name:{type:'string'}},required:['download_url','file_id'],additionalProperties:false};
export const RETURN_IMAGE_TOOL={
 name:'return_generation_image',title:'回傳生成圖片檔',
 description:'首選回傳方式。將對話中實際生成的原圖檔案直接回傳映構任務，不需使用者下載或把圖轉成 Base64。image_file 使用目前對話可存取的檔案引用（Work 可傳本地絕對路徑），由 ChatGPT 傳遞原檔；不可編造檔案或網址。須先讀取規格及全部參考圖並回報已讀。伺服器核對圖片內容並計算雜湊；只建立待人工驗收候選。相同任務及相同原圖重試不重複建立。',
 inputSchema:{type:'object',properties:{task_id:{type:'string'},spec_hash:{type:'string'},image_file:fileSchema,candidate_id:{type:'string',description:'可省略；若提供，重試時沿用同一 UUID。'},name:{type:'string'},note:{type:'string'},validate_only:{type:'boolean',description:'故障診斷用：設 true 只驗證檔案傳遞，不寫入圖片或建立候選；正常回傳省略此欄。'}},required:['task_id','spec_hash','image_file'],additionalProperties:false},
 outputSchema:{type:'object',properties:{id:{type:'string'},task_id:{type:'string'},spec_hash:{type:'string'},sha256:{type:'string'},mime:{type:'string'},byte_size:{type:'integer'},decision:{type:'string',enum:['pending']},reused:{type:'boolean'},validated_only:{type:'boolean'}},required:['task_id','spec_hash','sha256','mime','byte_size','validated_only'],additionalProperties:true},
 annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false,idempotentHint:true},
 _meta:{'openai/fileParams':['image_file'],'openai/toolInvocation/invoking':'正在傳遞圖片原檔','openai/toolInvocation/invoked':'圖片檔案處理完成'}
};
export function validateReturnImage(input){
 if(!input||!UUID.test(input.task_id||'')||!/^[a-f0-9]{64}$/.test(input.spec_hash||''))throw fail('任務識別碼或規格雜湊無效');
 if(input.validate_only!==undefined&&typeof input.validate_only!=='boolean')throw fail('檔案診斷參數必須是布林值');
 if(input.candidate_id!==undefined&&!UUID.test(input.candidate_id))throw fail('候選圖識別碼必須是 UUID');
 for(const [key,max] of [['name',500],['note',4000]])if(input[key]!==undefined&&(typeof input[key]!=='string'||input[key].length>max||key==='name'&&!input[key].trim()))throw fail('候選圖名稱或備註無效');
 const file=input.image_file;
 if(!file||typeof file!=='object'||Array.isArray(file)||typeof file.file_id!=='string'||!file.file_id.trim()||file.file_id.length>2048||typeof file.download_url!=='string'||!file.download_url||file.download_url.length>16384)throw fail('未收到可讀取的圖片檔案。請在保有生成原圖的對話中，使用「回傳生成圖片檔」重新傳送；不要自行填寫 Base64、sandbox 或 sediment 網址。',400,'file_not_provided');
 for(const key of ['mime_type','file_name'])if(file[key]!==undefined&&(typeof file[key]!=='string'||file[key].length>500))throw fail('圖片檔案資訊無效');
 let url;try{url=new URL(file.download_url)}catch{throw fail('圖片檔案連結無效，請重新傳遞原圖檔案',400,'file_url_invalid')}
 const host=url.hostname.toLowerCase();
 const trusted=host==='chatgpt.com'||host==='oaiusercontent.com'||/^[a-z0-9.-]+\.oaiusercontent\.com$/.test(host)||/^oais(?:dmntpr|dsorpr)[a-z0-9-]*\.blob\.core\.windows\.net$/.test(host)||/^oaisdmntpr[a-z0-9-]*aws\.s3\.[a-z0-9-]+\.amazonaws\.com$/.test(host);
 if(url.protocol!=='https:'||url.username||url.password||url.port&&url.port!=='443'||!trusted)throw fail('請使用 ChatGPT 原生檔案傳遞提供的圖片，不接受其他網站或裝置內部網址',400,'file_host_invalid');
 return file;
}
export async function readProvidedImage(input,{fetchImpl=fetch,timeoutMs=20000}={}){
 const file=validateReturnImage(input),controller=new AbortController();let timer;
 const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(fail('圖片原檔傳遞逾時，請在原對話重新回傳同一張圖片',504,'file_timeout'))},timeoutMs)});
 try{return await Promise.race([timeout,(async()=>{
  let response;try{response=await fetchImpl(file.download_url,{method:'GET',redirect:'manual',credentials:'omit',signal:controller.signal,headers:{Accept:'image/png,image/jpeg,image/webp,application/octet-stream'}})}catch{throw fail('無法讀取對話中的圖片原檔，請重新傳遞該檔案',502,'file_download_failed')}
  if(!response.ok){try{await response.body?.cancel()}catch{}throw fail([401,403,404,410].includes(response.status)?'圖片檔案連結已失效或不可讀，請在仍有原圖的對話重新回傳；不用先下載到手機':'圖片檔案服務暫時無法讀取，請重試回傳',response.status>=300&&response.status<400?400:502,'file_unavailable')}
  const data=await readLimited(response,LIMITS.imageBytes);if(!data.length)throw fail('收到的是空圖片檔案，請回傳生成原圖',400,'file_empty');
  let mime;try{mime=rasterMime(data)}catch{throw fail('收到的檔案不是有效的 PNG、JPG 或 WebP 圖片；請傳原圖檔案，不能只傳預覽連結',415,'file_format')}
  const sha256=await hash(data),seed=await hash('yinggou-candidate:'+input.task_id+':'+input.spec_hash+':'+sha256),variant=(parseInt(seed[16],16)&3|8).toString(16);
  const id=input.candidate_id||seed.slice(0,8)+'-'+seed.slice(8,12)+'-8'+seed.slice(13,16)+'-'+variant+seed.slice(17,20)+'-'+seed.slice(20,32);
  const ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[mime];
  return {data,payload:{candidate_id:id,spec_hash:input.spec_hash,sha256,mime,byte_size:data.length,name:input.name||file.file_name?.trim()||'生成候選.'+ext,note:input.note??''}};
 })()])}finally{clearTimeout(timer);controller.abort()}
}
