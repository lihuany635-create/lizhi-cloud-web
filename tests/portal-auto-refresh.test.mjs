import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,existsSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {resolve,dirname} from "node:path";

const root=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const read=path=>readFileSync(resolve(root,path),"utf8");
const html=read("index.html"),sw=read("sw.js");
const app=read("app.js"),workbench=read("production/ai-workbench.js");

test("PORTAL-REFRESH-01 all critical entry asset versions match Service Worker",()=>{
 for(const path of ["loader.js","app.js","finance/pages/home.js","study.css","workspace-ui.js"]){
   const rx=new RegExp(path.replaceAll(".","\\.")+"\\?v=(\\d+)","g");
   const entry=path==="finance/pages/home.js"?read("loader.js"):html;
   const version=[...entry.matchAll(rx)][0]?.[1];
   assert.ok(version,"Missing version for "+path);
   const matches=[...sw.matchAll(rx)].filter(x=>sw[x.index-1]==='"').map(x=>x[1]);
   assert.deepEqual(matches,[version],"SW must cache exactly the active version of "+path);
 }
 const workbenchVersion=read("workspace-ui.js").match(/production[/]ai-workbench[.]js[?]v=([0-9]+)/)?.[1];
 assert.ok(workbenchVersion,"Workbench import should be versioned");
 assert.ok(sw.includes('"production/ai-workbench.js?v='+workbenchVersion+'"'),
   "SW must cache current Workbench version");
 const version=Number(sw.match(/const CACHE="lizhi-cloud-v([0-9]+)"/)?.[1]);
 assert.ok(version>=170,"Portal must not regress to an older Service Worker");
});

test("PORTAL-REFRESH-02 new Goals assets are preloaded for owner portal",()=>{
 for(const file of [
   "finance/goals/p3-goals.css","finance/goals/p5-goals.css",
   "finance/goals/p3-goals-ui.js","finance/goals/p5-goals-ui.js",
   "finance/goals/p6-browser-client.js"
 ]){
   assert.ok(existsSync(resolve(root,file)),"Missing "+file);
   const source=file.endsWith(".css")?html:read("loader.js");
   const activeVersion=source.split(file+"?v=")[1]?.match(/^[0-9]+/)?.[0];
   assert.ok(activeVersion,"Entrypoint must version "+file);
   assert.ok(sw.includes(file+"?v="+activeVersion),"SW needs current "+file);
 }
});

test("PORTAL-REFRESH-03 detected upgrades never force reload without click",()=>{
 assert.match(app,/serviceWorker\.addEventListener\("controllerchange"/);
 assert.match(app,/if\(previousController&&next!==previousController\)offerRefresh\(\)/);
 assert.match(app,/button\.addEventListener\("click",\(\)=>location\.reload\(\)\)/);
 assert.match(app,/setInterval\(checkUpdate,600000\)/);
 assert.doesNotMatch(app,/setInterval\([^;]*location\.reload\(/s);
 assert.match(app,/document\.visibilityState!=="visible"\|\|updateRunning/);
});

test("PORTAL-REFRESH-04 workbench poll does not re-render unchanged content",()=>{
 assert.match(workbench,/const sameSnapshot = \(a, b\) => JSON\.stringify\(a\) === JSON\.stringify\(b\)/);
 assert.match(workbench,/if \(!quiet \|\| !unchanged\) render\(\)/);
 assert.match(workbench,/void load\(\{quiet:true\}\)/);
 assert.match(workbench,/seq !== loadSequence \|\| state\.tab !== 'side'/);
});

test("PORTAL-REFRESH-05 不在工作台面板時不發 API，回到面板後繼續",async()=>{
 const vm=await import("node:vm");
 let hidden=false, connected=true, tick, requests=0, cleared=0, editing=false;
 const rootElement={addEventListener(){},contains:()=>editing};
 const host={get isConnected(){return connected;},closest(selector){assert.equal(selector,"[hidden]");return hidden?{}:null;},replaceChildren(){},append(){}};
 const document={
   visibilityState:"visible",activeElement:{matches:()=>true},
   createElement:tag=>tag==="div"?rootElement:{}
 };
 const sandbox={host,document,
   window:{LizhiAuth:{client:{auth:{getSession:async()=>({data:{session:{access_token:"unit-test-only"}}})}}}},
   fetch:async()=>{requests++;return {ok:true,json:async()=>({projects:[],tasks:[],events:[],notices:[]})};},
   setInterval(fn,ms){assert.equal(ms,60000);tick=fn;return 7;},
   clearInterval(id){assert.equal(id,7);cleared++;}
 };
 vm.runInNewContext(workbench.replace("export function mount","function mount")+"\nmount(host);",sandbox);
 const drain=()=>new Promise(resolve=>setImmediate(resolve));
 await drain();assert.equal(requests,1);
 hidden=true;tick();await drain();assert.equal(requests,1);
 hidden=false;document.visibilityState="hidden";tick();await drain();assert.equal(requests,1);
 document.visibilityState="visible";editing=true;tick();await drain();assert.equal(requests,1);
 editing=false;tick();await drain();assert.equal(requests,2);
 connected=false;tick();await drain();assert.equal(cleared,1);assert.equal(requests,2);
});

test("PORTAL-REFRESH-06 entry status uses browser evidence and static capability boundaries",async()=>{
 const vm=await import("node:vm");
 const start=app.indexOf("const NAV_ENTRY_HINTS");
 const end=app.indexOf("function layout(content)",start);
 assert.ok(start>=0 && end>start);
 const labels=[{dataset:{navStatus:"phoneagent"}},{dataset:{navStatus:"imagegraph"}}];
 let selector;
 const navigator={onLine:true};
 const sandbox={navigator,document:{querySelectorAll(s){selector=s;return labels;}}};
 vm.runInNewContext(app.slice(start,end),sandbox);
 const {navEntryStatus:status,renderNavEntryStatus:markup,refreshNavEntryStatuses:refresh}=sandbox;
 assert.match(status("phoneagent",true),/唯讀.*狀態請進入查閱/);
 assert.match(status("dualai",true),/需工作電腦連線/);
 assert.match(status("hew3d",undefined),/本機編輯器.*須在頁面授權/);
 assert.match(status("imagegraph",true),/正式雲端工作台/);
 assert.doesNotMatch(status("imagegraph",true),/在線/);
 assert.equal(status("finance",false),"");
 assert.match(status("imagegraph",false),/此瀏覽器離線/);
 assert.doesNotMatch(status("phoneagent",true),/手機在線|裝置在線/);
 assert.match(markup("imagegraph"),/data-nav-status="imagegraph">正式雲端工作台/);
 assert.match(markup("animationflow"),/data-nav-status="animationflow" hidden/);
 assert.equal(markup("finance"),"");
 navigator.onLine=false;
 refresh();
 assert.equal(selector,".nav-list [data-nav-status]");
 for(const label of labels) {
   assert.match(label.textContent,/此瀏覽器離線/);
   assert.equal(label.hidden,false);
 }
 navigator.onLine=true;
 refresh();
 assert.doesNotMatch(labels[0].textContent,/離線/);
 assert.equal(labels[1].hidden,false);
 assert.doesNotMatch(labels[1].textContent,/離線/);
 assert.match(app,/addEventListener\("offline",refreshNavEntryStatuses\)/);
 assert.match(app,/addEventListener\("online",refreshNavEntryStatuses\)/);
 assert.match(read("workspace-ui.css"),/\[data-nav-status\]\[hidden\]\{display:none\}/);
});

test("PORTAL-REFRESH: remembers only allowlisted tool IDs and links to safe shortcuts",async()=>{
 const vm=await import("node:vm");
 const start=app.indexOf("const RECENT_TOOL_KEY");
 const end=app.indexOf("function renderHome()",start);
 assert.ok(start>=0&&end>start);
 const memory=new Map();
 const localStorage={setItem:(k,v)=>memory.set(k,v),getItem:k=>memory.get(k)};
 const navItems=[["engineering","工","工程中心"],["imagegraph","構","映構圖片工作台"]];
 const sb={localStorage,navItems,escapeHtml:v=>v};
 vm.runInNewContext(app.slice(start,end),sb);
 assert.equal(sb.recentTool(),null);
 for(const id of ["home","finance","chat","unknown","<script>"])sb.rememberRecentTool(id);
 assert.equal(memory.size,0);
 sb.rememberRecentTool("engineering");
 sb.rememberRecentTool("chat");
 assert.deepEqual([...memory.values()],["engineering"]);
 assert.equal(sb.recentTool(),"engineering");
 assert.match(sb.renderHomeShortcuts(),/回到上次工具：工程中心/);
 assert.match(sb.renderHomeShortcuts(),/data-route="imagegraph"/);
 assert.match(sb.renderHomeShortcuts(),/不同步文件或工作進度/);
 localStorage.setItem("lizhi-portal-recent-tool-v1","invalid");
 assert.equal(sb.recentTool(),null);
 assert.doesNotMatch(sb.renderHomeShortcuts(),/回到上次工具/);
 const denied={getItem(){throw Error("storage unavailable");},setItem(){throw Error("storage unavailable");}};
 assert.equal(sb.recentTool(denied),null);
 assert.doesNotThrow(()=>sb.rememberRecentTool("engineering",denied));
 const version=html.match(/workspace-ui\.css\?v=(\d+)/)?.[1];
 assert.ok(version && sw.includes('"workspace-ui.css?v='+version+'"'));
});

test("所有正式入口保留登入後的同站返回路徑；不接受外部跳轉",async()=>{
 const vm=await import("node:vm");
 const entries=JSON.parse(app.match(/const OPEN_ROUTES=(\[[^\n]+\]);/)[1]);
 const auth=read("auth.js"),from=auth.indexOf("  const allowedRoutes"),to=auth.indexOf("  function disconnectWorkbenches()");
 const location={origin:"https://example.test",pathname:"/archive/",search:""};
 const sandbox={location,URL,URLSearchParams};
 vm.runInNewContext(auth.slice(from,to),sandbox);
 for(const route of [...entries,"library","ai"]){
   location.search="?open="+encodeURIComponent(route)+"&unrelated="+encodeURIComponent("https://evil.invalid");
   const url=new URL(sandbox.returnURL());
   assert.equal(url.origin,location.origin);assert.equal(url.pathname,location.pathname);
   assert.deepEqual([...url.searchParams],[["open",route]],route);
 }
 for(const route of ["https://evil.invalid/","//evil.invalid/","not-a-route"]){
   location.search="?open="+encodeURIComponent(route);
   assert.equal(sandbox.returnURL(),"https://example.test/archive/");
 }
 const v=html.match(/auth\.js\?v=(\d+)/)?.[1];
 assert.ok(v&&sw.includes('"auth.js?v='+v+'"'));
});

async function backupFunctions(openDb){
 const vm=await import("node:vm");
 const start=app.indexOf("function parseBackupRecords(");
 const end=app.indexOf("let restoringBackup=",start);
 assert.ok(start>=0&&end>start);
 const sandbox={openDb};
 vm.runInNewContext(app.slice(start,end),sandbox);
 return sandbox;
}
const sampleNote=(id,title)=>({id,kind:"note",title});
test("備份匯入預覽分開計數，拒絕或無變更不會寫入",async()=>{
 const backup=await backupFunctions();
 const current=[sampleNote("a","old"),sampleNote("b","same"),sampleNote("d","unrelated")];
 const text=JSON.stringify({version:1,records:[sampleNote("a","new"),sampleNote("c","add"),{title:"same",kind:"note",id:"b"}]});
 let writes=0, seen;
 const read=async()=>current;
 const apply=async plan=>{writes+=plan.writes.length};
 const declined=await backup.processBackupSelection(text,{
   read,apply,approve:async p=>{seen=[p.added,p.updated,p.unchanged];return false;}
 });
 assert.equal(declined.status,"cancelled");
 assert.deepEqual(seen,[1,1,1]);
 assert.equal(writes,0);
 const unchanged=await backup.processBackupSelection(JSON.stringify({records:[sampleNote("b","same")]}),{
   read,apply,approve:()=>{throw Error("no changes must not prompt");}
 });
 assert.equal(unchanged.status,"unchanged");
 const approved=await backup.processBackupSelection(text,{
   read,approve:()=>true,apply:async plan=>{
     assert.equal(JSON.stringify(plan.writes.map(x=>x.id)),'["a","c"]');
     await apply(plan);
   }
 });
 assert.equal(approved.status,"applied");
 assert.equal(writes,2);
 for(const payload of [{version:2,records:[]},{records:[sampleNote("a","one"),sampleNote("a","two")]},{records:[{title:"bad"}]}]){
   await assert.rejects(backup.processBackupSelection(JSON.stringify(payload),{
      read:()=>{throw Error("must reject before database");},apply,approve:()=>true
   }),/識別碼|備份/);
 }
 assert.equal(writes,2);
});

test("預覽後資料變動會整批中止，執行中失敗也不留部分寫入",async()=>{
 let rows=new Map([["a",sampleNote("a","old")],["d",sampleNote("d","unrelated")]]);
 let failOn=null,transactions=0,putCalls=0;
 const openDb=async()=>({close(){},transaction(name,mode){
   assert.equal(name,"records");assert.equal(mode,"readwrite");transactions++;
   let abort=false;
   const pending=new Map(rows);
   const t={
     abort(){abort=true;queueMicrotask(()=>t.onabort());},
     objectStore(key){
       assert.equal(key,"records");
       return {
         getAll(){
           const req={result:[...rows.values()]};
           queueMicrotask(()=>{
             req.onsuccess();
             if(!abort){rows=pending;t.oncomplete();}
           });
           return req;
         },
         put(row){
           putCalls++;
           if(row.id===failOn)throw Error("fake write failure");
           pending.set(row.id,row);
         }
       };
     }
   };
   return t;
 }});
 const b=await backupFunctions(openDb);
 const records=[sampleNote("a","new"),sampleNote("b","add")];
 let p=b.planBackupRestore(records,[...rows.values()]);
 rows.set("a",sampleNote("a","changed by another tab"));
 await assert.rejects(b.applyBackupRestore(p),/預覽後有變動/);
 assert.equal(putCalls,0);
 p=b.planBackupRestore(records,[...rows.values()]);
 failOn="b";
 await assert.rejects(b.applyBackupRestore(p),/fake write failure/);
 assert.equal(rows.get("a").title,"changed by another tab");
 assert.equal(rows.has("b"),false);
 failOn=null;
 await b.applyBackupRestore(p);
 assert.equal(rows.get("a").title,"new");
 assert.equal(rows.get("b").title,"add");
 assert.equal(rows.get("d").title,"unrelated");
 assert.equal(transactions,3);
});
