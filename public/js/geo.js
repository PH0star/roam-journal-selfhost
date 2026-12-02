import {S,api,read,write} from "./store.js";
export const G={items:[],watch:null,room:"",native:false,busy:false,last:0,error:""};
let token="",heartbeat=0,tick=()=>{},note=()=>{},seq=0,posting=false;
export function wireGeo(render,notify){tick=render;note=notify;}
export async function locations(){if(!S.id||S.role==="viewer"||document.hidden){if(G.items.length){G.items=[];tick();}return;}const id=S.id;
 try{const stops=read("stop-gps",[]);if(stops.includes(id)){await api("geo-stop",{id,kind:"browser"});write("stop-gps",stops.filter(k=>k!==id));}const r=await api("locations",{id});if(id!==S.id)return;const updated=JSON.stringify([G.native,G.items])!==JSON.stringify([r.native,r.items]);G.items=r.items;G.native=r.native;if(updated)tick();}catch{/* status is visible through the connection indicator */}}
function detach(){if(G.watch!==null)navigator.geolocation.clearWatch(G.watch);clearInterval(heartbeat);G.watch=null;heartbeat=0;G.busy=false;token="";seq++;posting=false;}
export async function stopGeo(quiet=false){const id=G.room||S.id;detach();G.room="";G.error="";G.items=G.items.filter(p=>p.member!==S.member);tick();if(!id)return;
 const pending=read("stop-gps",[]);write("stop-gps",[...new Set([...pending,id])]);try{await api("geo-stop",{id,kind:"browser"});write("stop-gps",read("stop-gps",[]).filter(k=>k!==id));if(!quiet)note("已停止分享，位置已從地圖移除");}catch{if(!quiet)note("已在裝置停止定位，連線恢復後會移除地圖標記");}}
export async function switchGeo(){if(G.watch!==null||G.busy)await stopGeo(true);G.items=[];G.native=false;G.room="";G.error="";}
export async function startGeo(){
 if(!navigator.geolocation||!window.isSecureContext)throw Error("此瀏覽器無法定位，請用 HTTPS 開啟本站並允許位置權限");
 if(G.watch!==null||G.busy)return;G.busy=true;G.room=S.id;G.error="";G.last=0;const id=S.id;const turn=++seq;tick();
 try{const r=await api("geo-start",{id,kind:"browser"});if(turn!==seq)return;token=r.token;let sent=0;
 const success=async p=>{if(turn!==seq||posting||Date.now()-sent<9500)return;posting=true;sent=Date.now();try{await api("geo-push",{id,token,lat:p.coords.latitude,lng:p.coords.longitude,accuracy:p.coords.accuracy,timestamp:p.timestamp});if(turn!==seq)return;G.busy=false;G.last=p.timestamp;G.error="";await locations();tick();}catch(e){if(turn!==seq)return;G.error=e.message;if(e.status===403){await stopGeo(true);note("定位分享已到期，請重新開啟");}tick();}finally{if(turn===seq)posting=false;}};
 const failure=async e=>{if(turn!==seq)return;const msg=e.code===1?"瀏覽器未授予位置權限，請在網站權限中允許定位":e.code===2?"目前無法取得 GPS 訊號":"定位逾時，正在等候下一次更新";if(e.code===1)await stopGeo(true);G.error=msg;G.busy=false;note(msg);tick();};
 const options={enableHighAccuracy:true,maximumAge:20000,timeout:25000};G.watch=navigator.geolocation.watchPosition(success,failure,options);
 heartbeat=setInterval(()=>{if(!document.hidden&&turn===seq)navigator.geolocation.getCurrentPosition(success,failure,options);},50000);tick();
 }catch(e){G.busy=false;G.room="";G.error=e.message;tick();throw e;}
}
