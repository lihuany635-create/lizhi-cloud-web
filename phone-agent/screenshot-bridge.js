/* Development-only transport bridge. No credentials or Drive calls in this module.
 * Device screenshot provider and Drive uploader must be injected by an authorized backend.
 */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.LizhiScreenshotBridge=api;
})(typeof globalThis==='object'?globalThis:this,function(){
  'use strict';
  const MAX_BASE64=12_000_000;
  function validateJpegBase64(base64){
    if(typeof base64!=='string'||base64.length===0||base64.length>MAX_BASE64||base64.length%4===1||!/^[A-Za-z0-9+/]*={0,2}$/.test(base64))throw Error('INVALID_JPEG_BASE64');
    const decoded=decodeBase64(base64);
    if(decoded.length<4||decoded[0]!==0xff||decoded[1]!==0xd8||decoded[decoded.length-2]!==0xff||decoded[decoded.length-1]!==0xd9)throw Error('INVALID_JPEG_SIGNATURE');
    return decoded;
  }
  function decodeBase64(input){
    const abc='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const clean=input.replace(/=+$/,'');
    const output=new Uint8Array(Math.floor(clean.length*3/4));
    let buffer=0,bits=0,j=0;
    for(let i=0;i<clean.length;i++){const n=abc.indexOf(clean[i]);if(n<0)throw Error('INVALID_BASE64_CHAR');buffer=(buffer<<6)|n;bits+=6;if(bits>=8){bits-=8;output[j++]=(buffer>>bits)&255;}}
    return output.subarray(0,j);
  }
  function timestampName(device,date,annotated){
    if(!(date instanceof Date)||!Number.isFinite(date.getTime()))throw Error('INVALID_DATE');
    if(!/^[A-Za-z0-9+-]{1,24}$/.test(device))throw Error('INVALID_DEVICE');
    const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
    const p=Object.fromEntries(fmt.formatToParts(date).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
    return device+'_'+p.year+p.month+p.day+'_'+p.hour+p.minute+p.second+(annotated?'_標註':'')+'.jpg';
  }
  async function captureToJpeg({device,capture,annotated=false,now=new Date()}){
    if(typeof capture!=='function')throw Error('CAPTURE_ADAPTER_REQUIRED');
    const response=await capture(device);
    if(!response||response.mimeType!=='image/jpeg')throw Error('UNSUPPORTED_SCREENSHOT_FORMAT');
    const bytes=validateJpegBase64(response.data);
    return {name:timestampName(device,now,annotated),mimeType:'image/jpeg',bytes,device};
  }
  async function uploadVerified({file,folderId,upload,verify}){
    if(!file||file.mimeType!=='image/jpeg'||!(file.bytes instanceof Uint8Array))throw Error('INVALID_FILE');
    if(typeof folderId!=='string'||!folderId.trim())throw Error('FOLDER_REQUIRED');
    if(typeof upload!=='function'||typeof verify!=='function')throw Error('AUTHORIZED_UPLOAD_AND_VERIFY_ADAPTERS_REQUIRED');
    const created=await upload({name:file.name,mimeType:file.mimeType,bytes:file.bytes,folderId});
    if(!created||!created.id)throw Error('UPLOAD_NOT_CONFIRMED');
    const checked=await verify(created.id);
    if(!checked||checked.id!==created.id||checked.name!==file.name||checked.mimeType!=='image/jpeg'||!Array.isArray(checked.parents)||!checked.parents.includes(folderId))throw Error('DRIVE_READBACK_MISMATCH');
    return {verified:true,id:checked.id,name:checked.name,url:checked.webViewLink||null,folderId};
  }
  return {validateJpegBase64,timestampName,captureToJpeg,uploadVerified};
});
