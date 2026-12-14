// Owner-selected, local staged assets only. No system credentials or network upload.
// Node 22+, verified Chromium binary, pinned React runtime, ffmpeg and ffprobe.
import {getByteRange} from "./byte-range.mjs";
import {createServer} from 'node:http';
import {readFileSync,statSync,realpathSync,createReadStream,mkdtempSync,writeFileSync,renameSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve,relative,sep} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';

const fail=s=>{throw Error(s);};
const manifest=resolve(process.argv[2]||fail("Usage: CHROME_BIN=/path/chrome node render-licut.mjs job.json"));
const root=realpathSync(dirname(manifest));
const job=JSON.parse(readFileSync(manifest,'utf8'));
const within=p=>{
 const a=relative(root,p);
 if (a===".."||a.startsWith(".."+sep))fail("Job paths must stay inside its folder");
 return p;
};
const input=(p,max)=>{
 if(typeof p!=='string'||!p||p.includes('\0'))fail("Missing job file");
 const file=within(realpathSync(resolve(root,p)));
 const s=statSync(file);
 if(!s.isFile()||!s.size||s.size>max)fail("Job file size is not supported");
 return file;
};
const output=(p,extension)=>{
 if(typeof p!=='string'||!p.endsWith(extension)||p.includes('\0'))fail("Invalid output filename");
 const f=within(resolve(root,p));within(realpathSync(dirname(f)));
 try { statSync(f); fail("Output already exists: "+p); } catch(e) { if(e.code!=="ENOENT") throw e; }
 return f;
};
const MB=1024**2;
const dst=output(job.output,'.mp4');
const prev=job.preview===undefined?null:output(job.preview,'.png');
const previewTime=job.preview_time??0;
const fps=job.fps??30,longSide=job.long_side??1080;
if(!Number.isInteger(fps)||fps<1||fps>60||!Number.isInteger(longSide)||longSide<160||longSide>1080||typeof previewTime!=="number"||!Number.isFinite(previewTime)||previewTime<0)fail("Unsupported rendering settings");
const runtime=input(job.runtime,400000);
const hash=(b)=>createHash("sha256").update(b).digest("hex");
const runtimeBytes=readFileSync(runtime);
if(hash(runtimeBytes)!=="33b857d5f3a85341b05c29781bafc72ee5217dac844ffc4cbe24beba6a9cfcd1")fail("React runtime does not match tested build");
const project=JSON.parse(readFileSync(input(job.project,2*MB),'utf8'));
const p=project.app==='licut'?project.project:project;
if(!p||!Array.isArray(p.clips)||!p.clips.length||!Array.isArray(p.media))fail("This project has no timeline");
const tracks=[...p.clips,...p.music??[],...p.overlays??[]];
const ids=[...new Set(tracks.map(x=>x.mediaId))];
if(ids.length>24)fail("Too many source files for the current runner");
const paths=new Map();
const mime={'.mp4':'video/mp4','.webm':'video/webm','.mov':'video/quicktime','.png':'image/png','.jpeg':'image/jpeg','.jpg':'image/jpeg','.webp':'image/webp','.wav':'audio/wav','.mp3':'audio/mpeg','.m4a':'audio/mp4','.ogg':'audio/ogg'};
let bytes=0;
for(const id of ids){
 if(typeof id!=="string"||id.length>100||!Object.hasOwn(job.media??{},id))fail("Missing source asset: "+String(id).slice(0,100));
 const raw=job.media[id],f=input(raw,600*MB),type=mime[/\.[^.]+$/.exec(f.toLowerCase())?.[0]];
 if(!type)fail("Unsupported source type");
 bytes+=statSync(f).size;if(bytes>1200*MB)fail("Source batch is too large");
 paths.set(id,{file:f,type});
}
if(tracks.some(x=>x.lut?.id))fail("This runner does not yet ingest the separate LUT binary; it will not silently drop the effect");
const html=readFileSync(input(job.bundle,2*MB),'utf8');
if(hash(html)!=="efe97b8250d3429ff7a5a2d0ca5825b9c68f4abd7c08cf491cd744b4a86587ca")fail("LiCut browser bundle does not match tested build");
const original=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].at(-1)?.[1];
const end='})(React,ReactDOM);';
const start=original?.indexOf(end);
if(!original||start<0||original.indexOf(end,start+1)!==-1||original.includes('window.smokeRender=')||original.includes('window.renderLiCut='))fail("Unsupported LiCut browser build");
const key=randomUUID(), base='/'+key;
const cfg=JSON.stringify({fps,longSide,maxSeconds:120});
const mediaRequests={http200:0,http206:0,http416:0,requested_bytes:0,closed_early:0,served_bytes:0};
const hook=`
window.renderLiCut=async()=>{
 const supply=await (await fetch("job")).json();
 for(let i=0;i<supply.ids.length;i++){
  Tt.set(supply.ids[i],new URL("media/"+i,location.href).href);
 }
 const e=new Qn();
 document.body.appendChild(e.out);
 e.setProject({...gs(),...supply.project});
 const total=e.totalDuration(),config=${cfg};
 if(total>.0001&&total<=config.maxSeconds){
   const r=await e.exportVideo({fps:config.fps,longSide:config.longSide,quality:"medium",codec:"avc"});
   if(r.blob.size<1000||r.blob.size>180*1024**2)throw Error("Invalid result size");
   const bytes=new Uint8Array(await r.blob.arrayBuffer());
   let s="";
   for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));
   await r.cleanup?.();
   return {data:btoa(s),size:bytes.length,width:r.width,height:r.height,duration:total};
 }
 throw Error("This worker only renders projects up to 120 seconds");
};
`;
const script=original.replace(end,hook+end);
const app='<!doctype html><meta charset="utf-8"><div id="root"></div><script src="react"></script><script src="engine"></script>';
const state=JSON.stringify({project:p,ids});
const routes=new Map(ids.map((id,i)=>[base+'/media/'+i,paths.get(id)]));
const srv=createServer((req,res)=>{
 if(req.method!=="GET"||!req.url?.startsWith(base+"/"))return res.writeHead(404).end();
 res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self' blob:; style-src 'unsafe-inline'; media-src 'self' blob:; img-src 'self' blob: data:; connect-src 'self'; font-src 'self' data:; worker-src blob:;");
 res.setHeader("Cache-Control","no-store");
 const send=(type,data)=>res.writeHead(200,{"Content-Type":type}).end(data);
 if(req.url===base+"/")return send("text/html; charset=utf-8",app);
 if(req.url===base+"/react")return send("text/javascript; charset=utf-8",runtimeBytes);
 if(req.url===base+"/engine")return send("text/javascript; charset=utf-8",script);
 if(req.url===base+"/job")return send("application/json",state);
 const route=routes.get(req.url);
 if(!route)return res.writeHead(404).end();
 const size=statSync(route.file).size;
 const range=getByteRange(req.headers.range,size);
 const headers={"Content-Type":route.type,"Accept-Ranges":"bytes"};
 if(range.status===416){mediaRequests.http416++;return res.writeHead(416,{...headers,"Content-Range":"bytes */"+size}).end();}
 const {status,start,end}=range;
 const length=end-start+1;
 mediaRequests["http"+status]++;
 mediaRequests.requested_bytes+=length;
 if(status===206)headers["Content-Range"]="bytes "+start+"-"+end+"/"+size;
 const stream=createReadStream(route.file,{start,end,highWaterMark:128*1024});
 stream.on("error",()=>res.destroy());
 res.on("close",()=>{mediaRequests.served_bytes+=stream.bytesRead;if(!res.writableFinished)mediaRequests.closed_early++;stream.destroy();});
 res.writeHead(status,{...headers,"Content-Length":length});
 stream.pipe(res);
});
await new Promise((r,j)=>{srv.once("error",j);srv.listen(0,"127.0.0.1",r);});
const temp=mkdtempSync(join(tmpdir(),"licut-private-render-"));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const chrome=spawn(process.env.CHROME_BIN||"chromium",[
 "--headless",...(process.env.LICUT_TEST_SYNTHETIC_ONLY==="1"?["--no-sandbox"]:[]),"--disable-dev-shm-usage","--mute-audio","--no-first-run","--no-default-browser-check",
 "--disable-background-networking","--disable-background-timer-throttling","--disable-renderer-backgrounding",
 "--autoplay-policy=no-user-gesture-required","--enable-webgl","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader",
 "--remote-debugging-port=0","--user-data-dir="+temp,"about:blank"],{stdio:"ignore",env:{PATH:process.env.PATH||"",HOME:temp,XDG_CACHE_HOME:temp}});
let ws, timer;
try {
 let port;for(let i=0;i<100;i++){try{port=Number(readFileSync(join(temp,'DevToolsActivePort'),'utf8').split('\n')[0]);if(port)break;}catch{}await delay(100);}
 if(!port)fail("Chromium renderer failed to start");
 const tabs=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);
 await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 let seq=0;const pending=new Map();
 ws.onmessage=e=>{const d=JSON.parse(e.data);const q=pending.get(d.id);if(q){pending.delete(d.id);d.error?q[1](Error(d.error.message)):q[0](d.result);}};
 const cdp=(method,params)=>new Promise((r,j)=>{const k=++seq;pending.set(k,[r,j]);ws.send(JSON.stringify({id:k,method,params}));});
 await cdp('Page.navigate',{url:'http://127.0.0.1:'+srv.address().port+base+'/'});
 let ready;for(let i=0;i<100;i++){
  try{ready=(await cdp('Runtime.evaluate',{expression:'typeof renderLiCut==="function"',returnByValue:true})).result.value;}catch{}
  if(ready)break;await delay(100);
 }
 if(!ready)fail("Native LiCut renderer failed to load");
 const expire=new Promise((_,j)=>{timer=setTimeout(()=>j(Error("Rendering timed out")),180000);});
 const r=await Promise.race([cdp('Runtime.evaluate',{expression:'renderLiCut()',awaitPromise:true,returnByValue:true,userGesture:true}),expire]);
 if(r.exceptionDetails)fail(r.exceptionDetails.exception?.description??r.exceptionDetails.text);
 const {data,...meta}=r.result.value;
 const buffer=Buffer.from(data,'base64');
 if(buffer.length!==meta.size)fail("Received output size mismatch");
 const raw=join(temp,"raw.mp4");writeFileSync(raw,buffer);
 const readInfo=f=>JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,codec_type,width,height,duration:format=duration','-of','json',f],{encoding:'utf8'}));
 const pre=readInfo(raw).streams.find(s=>s.codec_type==="video");
 if(!pre||!Number.isFinite(Number(pre.duration))||Number(pre.duration)<=0||Math.abs(Number(pre.duration)-meta.duration)>2/fps||pre.width!==meta.width||pre.height!==meta.height)fail("Exported frames do not match timeline");
 const duration=Number(pre.duration), stage=dst+'.'+key+'.mp4';
 try {
  execFileSync('ffmpeg',['-nostdin','-v','error','-i',raw,'-map','0:v:0','-map','0:a:0?','-map_metadata','-1','-c:v','copy','-c:a','aac','-af','apad','-t',String(duration),'-movflags','+faststart',stage],{timeout:45000});
  const verified=readInfo(stage);
  if(!verified.streams.some(s=>s.codec_type==="video"&&s.codec_name==="h264")||Math.abs(Number(verified.format.duration)-duration)>.12)fail("Normalized output verification failed");
  if(prev)execFileSync('ffmpeg',['-nostdin','-v','error','-ss',String(Math.min(previewTime,Math.max(0,duration-.1))),'-i',stage,'-frames:v','1',prev],{timeout:20000});
  renameSync(stage,dst);
  console.log(JSON.stringify({saved:true,output:job.output,preview:job.preview??null,width:pre.width,height:pre.height,duration,audio:verified.streams.some(s=>s.codec_type==="audio"),bytes:statSync(dst).size,source_bytes:bytes,media_requests:mediaRequests}));
 }finally{try{rmSync(stage,{force:true});}catch{}}
} finally {
 clearTimeout(timer);
 ws?.close();chrome.kill();srv.close();
 setTimeout(()=>{try{rmSync(temp,{force:true,recursive:true});}catch{}},500).unref();
}
