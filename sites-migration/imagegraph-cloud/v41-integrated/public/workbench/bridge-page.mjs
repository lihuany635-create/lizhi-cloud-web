import {createBridgeServer} from './bridge-server.mjs?v=36';
import {openProjectStore} from './project-store.mjs?v=36';
import {bridgeAccountURL,BRIDGE_CONSENT_KEY,rememberedBridgeConsent} from './bridge-navigation.mjs?v=36';
export function mountBridgePage({scope=window,doc=document,server,now=Date.now}){
 const $=s=>doc.querySelector(s),status=$('#status'),allow=$('#allow'),back=$('#returnLibrary');let granted=false;
 const message='請用 Chrome 的分頁按鈕切回「立之雲端庫」，保留本連接分頁。手機「返回」會關閉分頁並中斷連線。';
 function forget(){granted=false;allow.disabled=false;back.hidden=true;try{scope.sessionStorage.removeItem(BRIDGE_CONSENT_KEY)}catch{}}
 function returnToLibrary(){
  if(!granted)return;
  try{if(!scope.opener||scope.opener.closed)throw Error();scope.opener.top.focus()}catch{}
  $('#returnHelp').textContent=message;
 }
 function grant({restore=false}={}){
  if(!scope.opener||scope.opener.closed){status.textContent='原雲端庫分頁已關閉，請回雲端庫重新連接。';return}
  server.allow();granted=true;allow.disabled=true;back.hidden=false;
  const u=new URL(scope.location.href);
  try{scope.sessionStorage.setItem(BRIDGE_CONSENT_KEY,JSON.stringify({origin:u.searchParams.get('client_origin'),nonce:u.searchParams.get('nonce'),time:now()}))}catch{}
  status.textContent='已允許連接，正在與雲端庫確認。';
  $('#returnHelp').textContent=message;
  if(!restore)returnToLibrary();
 }
 $('#bridgeAccount').href=bridgeAccountURL(scope.location.href);
 // Account navigation stays in the connection tab and preserves its opener.
 $('#bridgeAccount').target='_self';
 allow.onclick=()=>grant();back.onclick=returnToLibrary;
 $('#stop').onclick=()=>{forget();server.disconnect();status.textContent='已中斷連接。'};
 server.subscribe?.(state=>{if(state==='connected')status.textContent='私人交接已連接，可切回雲端庫操作。';else{forget();status.textContent='私人交接已中斷，請重新允許連接。'}});
 if(rememberedBridgeConsent(scope.sessionStorage,scope.location.href,now()))grant({restore:true});
 return {returnToLibrary};
}
if(typeof window!=='undefined'&&typeof document!=='undefined'){
 let store;
 try{mountBridgePage({server:createBridgeServer({getStore:()=>store??=openProjectStore()})})}
 catch(e){document.querySelector('#allow').disabled=true;document.querySelector('#status').textContent=e.message}
}
