import {emptyHistory,historyTarget,editName,advanceHistory,replayCommand,isItineraryEdit,itineraryHistory} from "./history.js";
import {canPlan,canInteract,maySave} from "./permissions.js";
import {uid,clone,checkDoc,merge,patches} from "./model.js";
const LS="roam-selfhost-v1:",mem=new Map();
export function read(k,fallback=null){try{const v=localStorage.getItem(LS+k);return v==null?fallback:JSON.parse(v);}catch{return mem.get(k)??fallback;}}
export function write(k,v){mem.set(k,v);try{localStorage.setItem(LS+k,JSON.stringify(v));return true;}catch{return false;}}
function device(){let d=read("device");if(!d){d=uid().replaceAll("-","")+uid().replaceAll("-","");write("device",d);}return d;}
export async function api(cmd,body={},options={}){
 let r;try{r=await fetch("/api/"+cmd,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json","X-Journal-Device":device()},body:JSON.stringify(body),signal:AbortSignal.timeout(options.timeout||16000)});}catch{throw Object.assign(Error("暫時無法連線"),{offline:true});}
 if(r.ok&&options.audio)return r.blob();
 let out;try{out=await r.json();}catch{throw Object.assign(Error("目前無法連線至旅程服務"),{offline:true});}
 if(!r.ok)throw Object.assign(Error(out.error||"同步失敗"),{status:r.status,code:out.code,offline:r.status>=500});return out;
}
let room=null,base=null,queue=[],version=0,saving=false,activeFlush=null,epoch=0;
let confirmedEdits=emptyHistory(),edits=confirmedEdits,conflictCommand=null,openRequest=0;
const rejected=new WeakMap();
let votesVersion=0, pollRequest=0;
const voting=new Set();
export const votePending=id=>voting.has(id);
export const S={doc:null,id:"",role:null,member:null,votes:null,guestCode:"",sync:"準備同步",trips:[],session:null,locked:false,conflict:"",storageFailed:false};
let listRequest=0;
const cacheKey=(key,session=S.session)=>session?.signedIn?"account:"+session.scope+":"+key:key;
const savedRoom=id=>read(cacheKey("room:"+id));
let cb=()=>{},notify=()=>{};
export function observe(fn,note){cb=fn;notify=note;}
function cache(){
 if(!room)return;
 // Keep the legacy queue format readable by a tab that still has the older app open.
 const snapshot={base,queue:queue.map(c=>c.ops),rev:version,role:S.role,member:S.member,votes:S.votes,guestCode:S.guestCode,scope:S.session?.scope,locked:S.locked};
 const meta=queue.map(({ops,...command})=>command);
 const ok=write(cacheKey("room:"+room),{...snapshot,history:confirmedEdits,queueMeta:meta});
 if(!ok)write(cacheKey("room:"+room),snapshot);
 S.storageFailed=!ok;
 write(cacheKey("current"),room);
 const prior=S.trips.find(t=>t.id===room);
 const item={...prior,id:room,name:S.doc.name,start:S.doc.start,days:S.doc.days,role:S.role,locked:S.locked};
 S.trips=[item,...S.trips.filter(x=>x.id!==room)];
}
const replaying=c=>c.type==="undo"||c.type==="redo";
function rebuild(){
 let d=base,h=confirmedEdits;
 const remaining=[];
 S.conflict="";conflictCommand=null;
 for(const command of queue){
   if(!conflictCommand && replaying(command) && historyTarget(h,command.type)?.id!==command.editId){
     rejected.set(command,"前一筆編輯未套用，這次操作已取消");continue;
   }
   remaining.push(command);
   if(conflictCommand)continue;
   try{d=checkDoc(merge(d,command.ops));h=advanceHistory(h,command);}
   catch(e){conflictCommand=command;S.conflict=e.message;S.sync="需處理衝突";}
 }
 queue=remaining;S.doc=d;edits=h;
 return !conflictCommand;
}
function adopt(id,snapshot){
 epoch++;saving=false;activeFlush=null;room=id;S.id=id;base=snapshot.base;version=snapshot.rev||0;
 voting.clear();votesVersion++;
 S.votes=snapshot.votes??null;S.guestCode=snapshot.guestCode||"";
 S.role=snapshot.role;S.member=snapshot.member;S.locked=!!snapshot.locked;
 confirmedEdits=canPlan(S.role)?itineraryHistory(snapshot.history):emptyHistory();
 queue=(snapshot.queue||[]).map((item,i)=>{
   const command=Array.isArray(item)?{...snapshot.queueMeta?.[i],ops:item}:item;
   return isItineraryEdit(command.ops)?command:{ops:command.ops};
 });
 S.sync="準備同步";rebuild();cache();cb();
}
function clearCurrent(){
 epoch++;openRequest++;saving=false;activeFlush=null;room=null;base=null;version=0;queue=[];voting.clear();
 confirmedEdits=emptyHistory();edits=confirmedEdits;conflictCommand=null;
 Object.assign(S,{id:"",doc:null,role:null,member:null,locked:false,votes:null,guestCode:"",conflict:"",sync:"已同步",storageFailed:false});
 cb();
}
function useSession(session){
 if(S.session&&S.session.scope!==session.scope){clearCurrent();S.trips=[];}
 S.session=session;
 // Anonymous offline use can reopen just the last verified trip on this device.
 // A signed-in account must be reidentified before its cached trips are shown.
 write("last-session",{scope:session.scope,signedIn:session.signedIn});
}
export async function openRoom(id,recoveredDoc=null){
 const request=++openRequest;
 try{
   const remote=await api("get",{id,withVotes:true});
   if(request!==openRequest)return;
   useSession(remote.session);
   if(room===id&&(saving||version>remote.rev)){await flush();return;}
   const saved=savedRoom(id) || read("room:"+id);
   const local=room===id?{queue,history:confirmedEdits,role:S.role,member:S.member,scope:S.session.scope}:saved;
   const sameIdentity=local?.member===remote.member&&local.role===remote.role&&(!local.scope||local.scope===S.session.scope);
   const incorporated=sameIdentity&&local.needCreate&&recoveredDoc&&JSON.stringify(remote.doc)===JSON.stringify(recoveredDoc);
   let history=sameIdentity?local.history:null;
   if(incorporated){
     history=itineraryHistory(history);
     for(const [i,item] of (local.queue||[]).entries()){
       const command=Array.isArray(item)?{...local.queueMeta?.[i],ops:item}:item;
       if(isItineraryEdit(command.ops))history=advanceHistory(history,command);
     }
   }
   adopt(id,{base:remote.doc,rev:remote.rev,role:remote.role,member:remote.member,locked:remote.locked,votes:remote.votes,guestCode:remote.guestCode,
     queue:sameIdentity&&!incorporated?local.queue:[],queueMeta:sameIdentity&&!incorporated?local.queueMeta:null,history});
   await flush();
 }catch(e){
   if(request!==openRequest)return;
   if(e.status===403||e.status===404){removeRoom(id);if(room===id)clearCurrent();throw e;}
   const prior=read("last-session");
   if(!e.offline||!prior||prior.signedIn||read("current")!==id)throw e;
   const saved=read("room:"+id);
   if(!saved?.scope||saved.scope!==prior.scope||saved.needCreate)throw e;
   if(!S.session)S.session={...prior,canCreate:false,isAdmin:false};
   if(room!==id)adopt(id,saved);
   S.sync="離線";cb();
 }
}
function removeRoom(id){
 write(cacheKey("room:"+id),null);S.trips=S.trips.filter(t=>t.id!==id);
 if(read(cacheKey("current"))===id)write(cacheKey("current"),"");
}
export async function makeRoom(doc,id=uid()){
 checkDoc(doc);
 if(!S.session?.canCreate)throw Error("這個身分尚未取得新增旅程權限");
 await api("create",{id,doc});await openRoom(id);await refreshList().catch(()=>{});
}
function draftDocument(saved){
 const ops=(saved.queue||[]).flatMap(command=>Array.isArray(command)?command:command.ops);
 return ops.length?checkDoc(merge(saved.base,ops)):saved.base;
}
export function pendingLocalTrips(){
 if(!S.session?.canCreate)return [];
 return read("trips",[]).filter(t=>{
   const saved=read("room:"+t.id);
   if(!saved?.needCreate||saved.role!=="owner"||!saved.base||S.trips.some(live=>live.id===t.id)||(saved.scope&&saved.scope!==S.session.scope))return false;
   return true;
 }).map(t=>({id:t.id,name:read("room:"+t.id).base.name}));
}
export async function recoverLocalTrip(id){
 if(!pendingLocalTrips().some(t=>t.id===id))throw Error("找不到可同步的旅程草稿");
 const saved=read("room:"+id),doc=draftDocument(saved);
 await api("create",{id,doc});await openRoom(id,doc);
 if(S.session.signedIn)write("room:"+id,{...saved,needCreate:false});
 await refreshList().catch(()=>{});
}
export async function refreshList(){
 const request=++listRequest,r=await api("list");
 if(request!==listRequest)return S.trips;
 useSession(r.session);
 if(room&&!r.trips.some(t=>t.id===room)){removeRoom(room);clearCurrent();}
 S.trips=r.trips;
 if(!room)S.sync="已同步";
 if(room)S.locked=!!S.trips.find(t=>t.id===room)?.locked;
 cb();return S.trips;
}
export async function forgetTrip(id){
 removeRoom(id);if(room===id)clearCurrent();
 const trips=await refreshList();if(!room&&trips.length&&!S.session?.isAdmin)await openRoom(trips[0].id);
}
export async function init(inviting){
 try{
   await refreshList();if(inviting)return;
   const current=read(cacheKey("current")),deviceCurrent=read("current");
   const remembered=S.trips.find(r=>r.id===current)||S.trips.find(r=>r.id===deviceCurrent);
   const id=remembered?.id||(!S.session.isAdmin&&S.trips[0]?.id);
   if(id)await openRoom(id);else clearCurrent();
 }catch(e){
   const prior=read("last-session"),id=read("current");
   if(e.offline&&!inviting&&!room&&id&&prior&&!prior.signedIn){try{await openRoom(id);return;}catch{}}
   S.sync="離線";cb();
 }
}
function ensureWritable(){
 if(S.role==="viewer")throw Error("此連結僅能檢視行程");
 if(!room)throw Error("旅程正在連線，請稍後再試");
 if(S.conflict)throw Error("請先處理同步衝突");
}
async function enqueue(command,doc){
 if(!maySave(S.role,S.member,S.doc,command.ops))throw Error("這項操作超出你的旅程權限");
 queue.push(command);S.doc=doc;edits=advanceHistory(edits,command);S.sync="待同步";cache();cb();
 const turn=epoch;
 await flush();
 if(rejected.has(command))throw Error(rejected.get(command));
 if(turn===epoch&&S.conflict)throw Error(S.conflict+"，請從同步狀態處理差異");
}
export async function change(fn,startingDoc=S.doc){
 ensureWritable();
 const next=clone(startingDoc);fn(next);checkDoc(next);
 const requested=patches(startingDoc,next);
 if(!requested.length)return;
 const doc=checkDoc(merge(S.doc,requested)),ops=patches(S.doc,doc);
 if(!ops.length)return;
 const command=canPlan(S.role)&&isItineraryEdit(ops)?{type:"edit",editId:uid(),label:editName(ops),ops}:{ops};
 await enqueue(command,doc);
}
export function historyStatus(){
 if(!room||!canPlan(S.role)||S.conflict)return {undo:null,redo:null};
 return {undo:historyTarget(edits,"undo")?.label||null,redo:historyTarget(edits,"redo")?.label||null};
}
export async function applyHistory(direction){
 ensureWritable();
 if(!canPlan(S.role))throw Error("只有建立者與可編輯旅伴可以復原或重做編輯");
 const command=replayCommand(edits,direction);
 if(!command)return null;
 let doc;
 try{doc=checkDoc(merge(S.doc,command.ops,true));}
 catch{throw Error("相關資料已變更，無法"+(direction==="undo"?"復原":"重做")+"這筆編輯");}
 await enqueue(command,doc);
 return command.label;
}
export function flush(){
 if(!room||S.conflict)return Promise.resolve();if(saving&&activeFlush)return activeFlush;activeFlush=performFlush();return activeFlush;
}
async function performFlush(){
 const turn=epoch,id=room;saving=true;S.sync="同步中";cb();
 try{
 while(queue.length){
   const command=queue[0];let result;
   try{result=await api("save",{id,ops:command.ops});}
   catch(e){
     if(epoch!==turn)return;
     if(e.status===409){
       const remote=await api("get",{id});if(epoch!==turn)return;
       base=remote.doc;version=remote.rev;
       if(replaying(command)){
         rejected.set(command,"相關資料已由旅伴更新，已保留最新內容");
         queue.shift();rebuild();cache();
         if(S.conflict)return;
         continue;
       }
       rebuild();conflictCommand=conflictCommand||command;S.conflict=S.conflict||e.message;S.sync="需處理衝突";cache();return;
     }
     if(e.status===400||e.status===403&&e.code==="operation_denied"){
       rejected.set(command,e.message);queue.shift();rebuild();notify(e.message);cache();
       if(S.conflict)return;
       continue;
     }
     throw e;
   }
   if(epoch!==turn)return;
   queue.shift();base=result.doc;version=result.rev;
   confirmedEdits=S.member===result.member&&canPlan(result.role)?advanceHistory(confirmedEdits,command):emptyHistory();
   S.role=result.role;S.member=result.member;rebuild();cache();if(S.conflict)return;
 }
 S.sync="已同步";cache();
 }catch(e){if(epoch===turn){S.sync=e.status===403?"存取已撤銷":"離線待同步";if(e.status===403)await handleRevoked(id);}}
 finally{if(epoch===turn){saving=false;activeFlush=null;cb();}}
}
async function handleRevoked(id){await forgetTrip(id);notify("旅程已移除或存取權已撤銷");}
export async function voteFor(favorite) {
 if(!room||!S.member||!canInteract(S.role)||voting.has(favorite))return;
 const turn=epoch,role=S.role,voted=!S.votes?.[favorite]?.mine;
 voting.add(favorite);votesVersion++;cb();
 try {
   await flush();
   if(turn!==epoch||role!==S.role)return;
   const result=await api("vote",{id:room,favorite,voted});
   if(turn===epoch && role===S.role){S.votes={...S.votes,[favorite]:result};cache();}
 } catch(err) {
   if(turn===epoch&&err.status===403)await poll();
   throw err;
 } finally {
   if(turn===epoch){voting.delete(favorite);votesVersion++;cb();}
 }
}
export async function poll(){
 if(saving||document.hidden)return;
 if(!room){await refreshList().catch(()=>{});return;}
 if(!S.conflict&&queue.length){await flush();return;}
 const turn=epoch,id=room,rev=version,votesAt=votesVersion,request=++pollRequest;
 try {
   const r=await api("get",{id,since:rev,withVotes:true});
   if(epoch!==turn||request!==pollRequest||saving||version!==rev)return;
   if(r.session&&S.session?.scope!==r.session.scope){await init(false);return;}
   const flagsChanged=JSON.stringify(S.session)!==JSON.stringify(r.session)||S.locked!==!!r.locked;
   if(r.session)useSession(r.session);S.locked=!!r.locked;
   const identityChanged=S.role!==r.role||S.member!==r.member;
   if(identityChanged){confirmedEdits=emptyHistory();edits=confirmedEdits;queue=[];voting.clear();votesVersion++;}
   const votesChanged=(identityChanged||(!voting.size&&votesAt===votesVersion))&&JSON.stringify(S.votes)!==JSON.stringify(r.votes);
   if(votesChanged)S.votes=r.votes;
   S.guestCode=r.guestCode||"";
   if(S.conflict&&!identityChanged){if(votesChanged||flagsChanged){cache();cb();}return;}
   const changed=!r.unchanged||identityChanged||votesChanged||flagsChanged||S.sync!=="已同步";
   S.role=r.role;S.member=r.member;
   if(!r.unchanged){base=r.doc;version=r.rev;}
   if(!r.unchanged||identityChanged)rebuild();
   S.sync="已同步";cache();if(changed)cb();
 } catch(e){if(epoch===turn){if(e.status===403)await handleRevoked(id);else {const changed=S.sync!=="離線";S.sync="離線";if(changed)cb();}}}
}
export async function discardConflict(){if(!S.conflict)return;const failed=conflictCommand||queue[0];queue=queue.filter(c=>c!==failed);rebuild();cache();await flush();}
