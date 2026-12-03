import {uid,checkDoc,merge} from "./model.js";
import {read,write,deviceActive} from "./device-data.js";

function device(){let d=read("device");if(!d){d=uid().replaceAll("-","")+uid().replaceAll("-","");write("device",d);}return d;}
export async function api(cmd,body={},options={}){
 if(!deviceActive())throw Error("此裝置狀態已變更，請重新開啟旅途手帳");
 let r;try{r=await fetch("/api/"+cmd,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json","X-Journal-Device":device()},body:JSON.stringify(body),signal:AbortSignal.timeout(options.timeout||16000)});}catch{throw Object.assign(Error("暫時無法連線"),{offline:true});}
 if(r.ok&&options.audio)return r.blob();
 let out;try{out=await r.json();}catch{throw Object.assign(Error("目前無法連線至旅程服務"),{offline:true});}
 if(!r.ok)throw Object.assign(Error(out.error||"同步失敗"),{status:r.status,code:out.code,offline:r.status>=500});return out;
}

export function draftDocument(saved){
 const ops=(saved.queue||[]).flatMap(command=>Array.isArray(command)?command:command.ops);
 return ops.length?checkDoc(merge(saved.base,ops)):saved.base;
}
