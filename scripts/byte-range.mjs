export function getByteRange(header,size) {
 if(!Number.isSafeInteger(size)||size<=0) throw Error("Invalid file size");
 if(header===undefined) return {status:200,start:0,end:size-1};
 const m=typeof header==="string"?/^bytes=(\d*)-(\d*)$/.exec(header):null;
 if(!m||(!m[1]&&!m[2])) return {status:416};
 const [a,b]=m.slice(1).map(v=>v===""?null:Number(v));
 if([a,b].some(n=>n!==null&&(!Number.isSafeInteger(n)||n<0))||a===null&&b===0||a!==null&&(a>=size||b!==null&&b<a))return {status:416};
 return {status:206,start:a===null?Math.max(0,size-b):a,end:a===null||b===null?size-1:Math.min(b,size-1)};
}
