import {canPlan,canCopyTrip,canInteract,canManageExpense,roleNames,assignableRoles} from "./permissions.js";
import {discoveryDialog} from "./discovery-dialog.js";
import {publishedPlaces,curatedPlace,loadDirectory,recommendPlace,tagList} from "./discovery.js";
import {compose,managePost} from "./conversation-dialog.js";
import {uid,clone,newDoc,nextCopyName,blankPlace,categories,modes,catNames,schedule,dailySchedules,clock,duration,money,navUrl,mapUrl,roadFor,coordsFrom,hasCoords,dateText,today,km,legOrigins,clearChangedLegs,samePlace,isScheduled} from "./model.js";
import {S,api,change,makeRoom,refreshList,forgetTrip,pendingLocalTrips,recoverLocalTrip,poll,flush,discardConflict,init} from "./store.js";
import {G,startGeo,stopGeo,switchGeo,locations} from "./geo.js";
import {esc,ico,opts,photo,avatar,link,empty,signInLink} from "./ui.js";
import {installInstructions,offerInstallation} from "./pwa.js";

const host=document.getElementById("overlay");let previous=null,curr=null,context=null,version=0;
const siteOrigin=()=>location.origin==="null"?new URL(import.meta.url).origin:location.origin;
function clearInvitation(){
 if(new URLSearchParams(location.hash.slice(1)).has("invite"))history.replaceState(null,"",location.pathname+location.search);
}
const val=(form,key)=>String(new FormData(form).get(key)??"").trim();
const op=(label,key,icon="",cls="btn")=>'<button type="button" class="'+cls+'" data-op="'+esc(key)+'">'+(icon?ico(icon,16):"")+esc(label)+'</button>';
const field=(label,input)=>'<label class="field"><span>'+label+'</span>'+input+'</label>';
const inp=(name,value="",type="text",attrs="")=>'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+attrs+'>';
const sel=(name,list,value)=>'<select name="'+name+'">'+opts(list,value)+'</select>';
const grid=(...a)=>'<div class="formgrid">'+a.join("")+'</div>';
const paragraph=t=>'<p class="formnote">'+esc(t)+'</p>';
function modal(title,body,{submit="",onSubmit=null,onOp=null,foot="",onClose=null,wide=false}={}){
 if(!curr)previous=document.activeElement;version++;curr={onSubmit,onOp,onClose,doc:S.doc};host.innerHTML='<div class="backdrop"><section class="dialog '+(wide?'wide':'')+'" role="dialog" aria-modal="true" aria-labelledby="dlg-title"><div class="dlghead"><h2 id="dlg-title">'+esc(title)+'</h2>'+op("","close","close","iconbtn closebtn")+'</div><form><div class="dlgbody">'+body+'</div><div class="errorbox" role="alert" hidden></div>'+(submit||foot?'<div class="dlgfoot">'+foot+(submit?op("取消","close","","btn")+'<button class="btn primary" type="submit">'+esc(submit)+'</button>':'')+'</div>':'')+'</form></section></div>';host.querySelector(".closebtn").setAttribute("aria-label","關閉視窗");document.body.classList.add("modal-open");host.querySelector(".closebtn").focus({preventScroll:true});return host.querySelector("form");
}
export function closeDialog(){if(!curr)return;const cb=curr.onClose;curr=null;version++;host.innerHTML="";document.body.classList.remove("modal-open");if(previous?.isConnected)previous.focus({preventScroll:true});previous=null;if(cb)cb();}
function message(m){const n=host.querySelector(".errorbox");if(n){n.hidden=false;n.textContent=m;}}
host.addEventListener("click",async e=>{if(e.target.classList.contains("backdrop")){closeDialog();return;}const b=e.target.closest("[data-op]");if(!b||!curr)return;if(b.dataset.op==="close"){closeDialog();return;}const ver=version;try{b.disabled=true;await curr.onOp?.(b.dataset.op,host.querySelector("form"),b);}catch(err){if(ver===version)message(err.message);}finally{if(b.isConnected)b.disabled=false;}});
host.addEventListener("submit",async e=>{e.preventDefault();if(!curr?.onSubmit)return;const f=e.target,button=f.querySelector('button[type="submit"]'),ver=version;if(button?.disabled)return;if(button)button.disabled=true;try{await curr.onSubmit(f);}catch(err){if(version===ver)message(err.message);}finally{if(button?.isConnected)button.disabled=false;}});
document.addEventListener("keydown",e=>{if(!curr)return;if(e.key==="Escape"){closeDialog();return;}if(e.key==="Tab"){const focus=[...host.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled):not([type="hidden"]),select:not(:disabled),textarea:not(:disabled),summary')].filter(x=>x.getClientRects().length);if(!focus.length)return;const first=focus[0],last=focus.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}});
async function copied(text,fallback){try{await navigator.clipboard.writeText(text);context.toast("已複製到剪貼簿");}catch{const n=fallback||document.createElement("textarea");if(!fallback){host.querySelector(".dlgbody").append(n);n.value=text;}n.select();if(document.execCommand("copy"))context.toast("已複製到剪貼簿");else context.toast("文字已選取，可手動複製");}}
function okay(msg){closeDialog();context.toast(msg);}
async function update(fn,msg){await change(fn,curr?.doc||S.doc);okay(msg);}
function confirm(title,text,run){modal(title,paragraph(text),{submit:"確認",onSubmit:run});}
async function imageData(file,cover=false){if(!file)return "";if(!file.type.startsWith("image/"))throw Error("請選擇圖片檔");if(file.size>20*1024*1024)throw Error("請選擇小於 20 MB 的圖片");const url=URL.createObjectURL(file);try{const img=new Image();img.src=url;await img.decode();const scale=Math.min(1,(cover?1250:420)/Math.max(img.width,img.height));const c=document.createElement("canvas");c.width=Math.max(1,Math.round(img.width*scale));c.height=Math.max(1,Math.round(img.height*scale));c.getContext("2d").drawImage(img,0,0,c.width,c.height);const data=c.toDataURL("image/webp",.70);if(data.length>245000)throw Error("圖片過大，請換一張較小的圖片");return data;}finally{URL.revokeObjectURL(url);}}
function tripForm(fresh){if(fresh&&!S.session?.canCreate)return;const pendingId=fresh?uid():null;const d=fresh?newDoc():S.doc;const f=modal(fresh?"新增旅程":"編輯旅程",field("旅程名稱",inp("name",fresh?"":d.name,"text",'required maxlength="80" placeholder="例如：京都秋日散策"'))+field("目的地",inp("region",d.region,"text",'maxlength="100" placeholder="城市或地區"'))+grid(field("出發日期",inp("start",d.start,"date","required")),field("行程天數",inp("days",d.days,"number",'min="1" max="60" required')))+(fresh?field("你的旅伴暱稱",inp("me","","text",'required maxlength="40" placeholder="旅伴會看到這個名字"')):"")+field("更換封面照片（選填）",'<input name="coverfile" type="file" accept="image/*">'),{submit:fresh?"建立旅程":"儲存變更",onSubmit:async form=>{const name=val(form,"name"),region=val(form,"region"),days=Number(val(form,"days")),start=val(form,"start"),img=await imageData(form.elements.coverfile.files[0],true);if(fresh){const doc=newDoc(name,start,days,region,val(form,"me"));doc.cover=img;await switchGeo();await makeRoom(doc,pendingId);closeDialog();context.go("overview");context.toast("已建立新旅程");}else{if(S.doc.stops.some(p=>p.day>=days))throw Error("縮短天數前，請先移動或移除超出日期的景點");await update(x=>Object.assign(x,{name,region,start,days,cover:img||x.cover}),"旅程已更新");}}});}
function inviteEntry(){
 modal("加入旅程",field("旅伴邀請連結",inp("inviteLink","","text",'required autocomplete="off" autocapitalize="none" placeholder="貼上旅伴傳來的邀請連結"')),{submit:"查看邀請",onSubmit:f=>{
   const raw=val(f,"inviteLink");let token=raw;
   if(!/^[a-f0-9]{64}$/.test(raw)){
     let url;try{url=new URL(raw);}catch{throw Error("請貼上完整的旅伴邀請連結");}
     if(url.origin!==siteOrigin())throw Error("請使用這個旅途手帳網站的邀請連結");
     token=new URLSearchParams(url.hash.slice(1)).get("invite")||"";
   }
   if(!/^[a-f0-9]{64}$/.test(token))throw Error("這個連結缺少有效的旅伴邀請碼");
   return join(token);
 }});
}
function copyRoom(trip){
 if(!canCopyTrip(S.session,trip.role))return;
 const requestId=uid();
 const scopes=[["plan","只複製旅程規劃"],["team","規劃與旅伴名單"],["ledger","規劃、旅伴名單與旅費明細"]];
 const hints={plan:"籌備項目由你負責，實際花費從零開始。",team:"沿用旅伴暱稱與籌備分工，實際花費從零開始。",ledger:"沿用旅伴分工，並保留原記帳日期、墊款人與分攤對象。"};
 const me=S.id===trip.id?S.doc?.members.find(m=>m.id===S.member)?.name:"";
 const form=modal("複製旅程",paragraph("沿用「"+trip.name+"」的 "+trip.days+" 天行程、必推景點、預算與籌備清單。")+
   field("新旅程名稱",inp("name",nextCopyName(trip.name,S.trips),"text",'required maxlength="80"'))+
   grid(field("新出發日期",inp("start",trip.start,"date","required")),field("我的旅伴暱稱（選填）",inp("nickname",me||"","text",'maxlength="40" placeholder="沿用原暱稱，預設為「我」"')))+
   field("複製內容",sel("scope",scopes,"plan"))+'<p class="formnote" data-scope-note aria-live="polite">'+hints.plan+'</p>'+
   paragraph("新旅程由你建立，旅伴需重新受邀。籌備項目重設為待辦，留言、會合、定位與票數留在原旅程。"),{
   submit:"建立新旅程",onClose:rooms,onSubmit:async f=>{
     if(S.id===trip.id){
       await flush();
       if(S.id!==trip.id||S.conflict||S.sync!=="已同步")throw Error("請先完成來源旅程的同步，再複製最新行程。");
     }
     if(!f.isConnected)return;
     const {id}=await api("copy-trip",{sourceId:trip.id,requestId,name:val(f,"name"),start:val(f,"start"),nickname:val(f,"nickname"),scope:val(f,"scope")});
     if(!f.isConnected){await refreshList().catch(()=>{});context.toast("新旅程已加入旅程清單");return;}
     curr.onClose=null;
     try{await context.switchRoom(id);context.toast("已建立獨立的新旅程");}
     catch{await refreshList().catch(()=>{});context.toast("新旅程已建立，可從旅程清單開啟。");}
   }});
 form.elements.scope.addEventListener("change",()=>{form.querySelector("[data-scope-note]").textContent=hints[form.elements.scope.value];});
}
function deleteRoom(trip){
 const details="刪除後，所有旅伴都會失去這趟旅程的行程、留言、位置與分帳資料，邀請連結也會失效。";
 modal("刪除「"+trip.name+"」",paragraph(details)+field("輸入旅程名稱以確認",inp("name","","text",'required autocomplete="off"')),{submit:"刪除旅程",onSubmit:async f=>{
   if(val(f,"name")!==trip.name.trim())throw Error("輸入的名稱與旅程不符");
   await api("delete-trip",{id:trip.id});
   await forgetTrip(trip.id);closeDialog();context.go("overview");context.toast("已刪除「"+trip.name+"」");
 }});
}
function tripRow(t,admin){
 const duplicate=canCopyTrip(S.session,t.role)?op("複製旅程","duplicate","copy","btn small"):"";
 const lock=admin?op(t.locked?"解除鎖定":"鎖定保護","lock","","btn small"):"";
 const remove=(admin||t.creator)&&!t.locked?op("刪除","delete","trash","btn small trip-delete"):"";
 const label=(admin?"系統管理員":roleNames[t.role])+(t.locked?" · 已鎖定保護":"");
 return '<div class="trip-list-item" data-trip="'+esc(t.id)+'"><button type="button" class="roomrow" data-op="switch"><span class="itemicon">'+ico("bag")+'</span><span><b>'+esc(t.name)+'</b><small>'+esc(t.start)+' · '+t.days+' 天 · '+esc(label)+'</small></span>'+(t.id===S.id?'<i>目前旅程</i>':ico("right",16))+'</button>'+(duplicate||lock||remove?'<div class="trip-row-actions">'+duplicate+lock+remove+'</div>':'')+'</div>';
}
async function rooms(){
 const busy=modal("我的旅程",paragraph("正在讀取旅程名單…"));
 try{
   const trips=await refreshList();if(!busy.isConnected)return;
   const admin=S.session.isAdmin;
   const rows=trips.map(t=>tripRow(t,admin)).join("");
   const drafts=pendingLocalTrips();
   const recovery=drafts.length?'<details class="details"><summary>這台裝置尚未同步的旅程</summary>'+drafts.map(d=>'<div class="lineitem"><div>'+esc(d.name)+'</div><button class="btn small" type="button" data-op="recover" data-trip="'+esc(d.id)+'">同步草稿</button></div>').join("")+'</details>':"";
   const actions=op("加入旅程","join","link")+(S.session.canCreate?op("新增旅程","new","plus","btn primary"):"");
   const account=(admin?paragraph("站主可管理本站所有旅程。鎖定可防止旅程被刪除。"):"")+'<div class="directory-signin">'+signInLink("/",S.session.signedIn)+'</div>';
   modal(admin?"旅程管理":"我的旅程",account+'<div class="trip-directory">'+(rows||paragraph("目前沒有旅程。"))+'</div>'+recovery,{foot:actions,onOp:async(k,f,b)=>{
     if(k==="recover"){await recoverLocalTrip(b.dataset.trip);closeDialog();context.go("overview");return;}
     if(k==="new"){tripForm(true);return;}if(k==="join"){inviteEntry();return;}
     const t=trips.find(r=>r.id===b.closest("[data-trip]")?.dataset.trip);if(!t)return;
     if(k==="duplicate"){copyRoom(t);return;}
     if(k==="switch")await context.switchRoom(t.id);
     if(k==="delete")deleteRoom(t);
     if(k==="lock"){
       await api("trip-lock",{id:t.id,locked:!t.locked});
       if(f.isConnected){await rooms();context.toast(t.locked?"已解除防刪鎖定":"已開啟防刪鎖定");}
     }
   }});
 }catch(e){if(busy.isConnected)modal("我的旅程",paragraph(e.message),{foot:op("重新讀取","retry"),onOp:rooms});}
}
const parseClock=v=>{if(!v)return null;const [h,m]=v.split(":").map(Number);return h*60+m;};
const timeInput=v=>v==null?"":String(Math.floor(v/60)%24).padStart(2,"0")+":"+String(v%60).padStart(2,"0");
function placeForm({spot=null,favorite=false,template=null}={}){
 const d=S.doc,existing=!!spot,p=clone(spot||template||blankPlace());let currentPhoto=p.photo||"",selectedKey=p.key||null;
 const originalFavorite=!favorite&&spot?d.favorites.find(f=>samePlace(f,spot)):null;
 const originalStop=favorite&&spot?d.stops.find(s=>samePlace(s,spot)):null;
 let favoriteId=spot?.favoriteId||originalFavorite?.id||(!favorite&&template&&d.favorites.find(v=>v.id===template.id)?.id)||null;
 const sourceStop=spot?.sourceStop||originalStop?.id;
 const fromRecommendation=!!(!favorite&&!spot&&template&&favoriteId);const initialDay=spot?.day??context.U.day;let travelOrigin=spot&&!favorite?legOrigins(d.stops).get(spot.id):undefined;
 const sources=()=>[...d.favorites.map(x=>["f:"+x.id,x.name+"（推薦）"]),...publishedPlaces().map(x=>["c:"+x.key,x.name])];
 const basic=(!existing?field("快速帶入景點",sel("preset",[["","自行填寫或選擇景點"],...sources()],"")):"")+field("景點名稱",inp("name",p.name,"text",'required maxlength="100" placeholder="輸入景點名稱"'))+
 '<div class="lookup">'+op("查詢地點座標","lookup","search","btn small")+'<span>OpenStreetMap</span></div><div class="searchresults"></div>'+
 grid(field("地區",inp("area",p.area,"text",'maxlength="140" placeholder="例如：花蓮・新城"')),field("景點類型",sel("category",categories.map(c=>[c,c]),p.category)))+
 field("旅遊重點",'<textarea name="note" rows="2" maxlength="2000" placeholder="想做的事、想拍的風景…">'+esc(p.note)+'</textarea>');
 const timing=favorite?field("建議停留分鐘",inp("stay",p.stay,"number",'min="0" max="1440" required')):('<div class="formsection"><b>'+ico("clock",17)+'行程時間</b></div>'+grid(field("安排日期",sel("day",Array.from({length:d.days},(_,i)=>[i,"Day "+(i+1)+" · "+dateText(d.start,i)]),initialDay)),field("行程順序",'<select name="placeOrder"></select>'))+
 grid(field("抵達方式",sel("mode",Object.entries(modes).map(([k,m])=>[k,m.name]),p.mode||"driving")),field("路程分鐘",inp("travel",p.travel??"","number",'min="0" max="10080" placeholder="依交通方式自動估算"')))+
 grid(field('<span class="arrival-label">抵達時間</span>',inp("arrive","","time")),field("離開時間",inp("depart","","time")))+
 grid(field("停留分鐘",inp("stay",p.stay,"number",'min="0" max="1440" required')),field("抵達時間設定",sel("timeMode",[["auto","隨前一站自動推算"],["manual","手動指定抵達"]],p.arrival!=null?"manual":"auto")))+
 '<div class="dayoffset" hidden>'+field("抵達日偏移",sel("offset",Array.from({length:7},(_,i)=>[i,i?"第 "+(i+1)+" 天凌晨／白天":"當日"]),Math.floor((p.arrival||0)/1440)))+'</div><small class="timinghint formnote"></small>');
 const visual='<details class="details" '+(!existing&&!template?'open':'')+'><summary>地圖連結、座標與縮圖</summary>'+field("地圖連結",inp("link",p.link,"url",'maxlength="2000" placeholder="貼上 Google 地圖或其他地圖連結"'))+grid(field("緯度",inp("lat",p.lat??"","number",'step="any" min="-90" max="90" placeholder="例 24.0278"')),field("經度",inp("lng",p.lng??"","number",'step="any" min="-180" max="180" placeholder="例 121.6313"')))+field("更換縮圖",'<input type="file" name="photoFile" accept="image/*">')+field("或貼上 HTTPS 圖片網址",inp("photoUrl",/^https:/.test(currentPhoto)?currentPhoto:"","url",'placeholder="https://…"'))+'<div class="thumbpreview"></div></details>';
 const title=favorite?(existing?"編輯推薦景點":"新增推薦景點"):(existing?"編輯景點":"新增行程景點");
 let results=[];function currentPlace(f){const lat=val(f,"lat"),lng=val(f,"lng");if((lat==="")!==(lng===""))throw Error("經緯度請一起填寫");const q={name:val(f,"name"),area:val(f,"area"),category:val(f,"category"),note:val(f,"note"),link:val(f,"link"),lat:lat===""?null:Number(lat),lng:lng===""?null:Number(lng),stay:Number(val(f,"stay")),photo:currentPhoto};if(selectedKey)q.key=selectedKey;if(!favorite&&favoriteId)q.favoriteId=favoriteId;if(favorite&&sourceStop)q.sourceStop=sourceStop;return q;}
 function ordered(f,keep=false){if(favorite)return;const day=Number(f.elements.day.value),rest=schedule(d,day).filter(x=>x.id!==spot?.id);const list=Array.from({length:rest.length+1},(_,i)=>[i,i===rest.length?"最後一站":'第 '+(i+1)+' 站 · '+rest[i].name+' 前']);const pos=keep&&existing&&day===spot.day?schedule(d,day).findIndex(x=>x.id===spot.id):rest.length;f.elements.placeOrder.innerHTML=opts(list,pos);}
 function trial(f){const q=currentPlace(f),day=Number(f.elements.day.value),pos=Number(f.elements.placeOrder.value);const row={...q,id:spot?.id||"draft-preview",day,order:pos,mode:f.elements.mode.value,travel:f.elements.travel.value===""?null:Number(f.elements.travel.value),arrival:null,road:p.road||null};if(f.elements.timeMode.value==="manual"&&f.elements.arrive.value)row.arrival=parseClock(f.elements.arrive.value)+1440*Number(f.elements.offset.value);const a=schedule(d,day).filter(x=>x.id!==spot?.id);const predecessor=a[pos-1]?.id;
 if(predecessor!==travelOrigin){f.elements.travel.value="";row.travel=null;row.road=null;travelOrigin=predecessor;}a.splice(pos,0,row);const otherDays=d.stops.filter(v=>v.day!==day&&v.id!==spot?.id).map(v=>({...v}));const draft={...d,stops:[...otherDays,...a.map((x,i)=>({...x,order:(i+1)*100}))]};clearChangedLegs(draft.stops,legOrigins(d.stops),row.id);return {row,data:schedule(draft,day).find(x=>x.id===row.id),order:a.map(x=>x.id)};}
 function recalc(f){if(favorite)return;let r;try{r=trial(f).data;}catch{return;}const manual=f.elements.timeMode.value==="manual";f.querySelector(".dayoffset").hidden=!manual;f.querySelector(".arrival-label").textContent=manual?"原訂抵達時間":"預計抵達時間";if(!manual)f.elements.arrive.value=timeInput(r.arrive);f.elements.depart.value=timeInput(r.depart);const hint=r.delay?"依目前行程順延 "+duration(r.delay)+"，預計 "+clock(r.arrive)+" 抵達、"+clock(r.depart)+" 離開。":r.arrive===null||r.leg===null?"補上缺少的路段時間或座標，即可推算後續時段。":r.prior?"路程 "+duration(r.leg)+(r.travel!==null?"，已套用手動設定。":roadFor(r.prior,r)?"，依已儲存的道路路線計算。":"，依距離與交通方式估算。"):r.arrival!=null?"當日第一站，原訂 "+clock(r.arrival)+" 抵達。":"這是當日第一站，預設 09:00 抵達。";f.querySelector(".timinghint").textContent=hint;}
 function preview(f){f.querySelector(".thumbpreview").innerHTML=currentPhoto?photo({name:p.name||"景點",photo:currentPhoto}):"";}
 function fill(f,t){for(const k of ["name","area","category","note","link","lat","lng","stay"])f.elements[k].value=t[k]??"";currentPhoto=t.photo||"";selectedKey=t.key||null;f.elements.photoUrl.value=/^https:/.test(currentPhoto)?currentPhoto:"";preview(f);recalc(f);}
 const f=modal(title,basic+timing+visual,{wide:true,submit:existing?"儲存變更":favorite?"加入推薦清單":"加入行程",foot:existing?op("移除","delete","trash","dangerlink"):"",onOp:async(k,form,b)=>{
 if(k==="delete"){const key=favorite?"favorites":"stops";confirm("移除景點","從本旅程移除「"+p.name+"」？相關花費會保留在旅費明細。",()=>update(x=>{const before=legOrigins(x.stops);x[key]=x[key].filter(v=>v.id!==p.id);if(!favorite)clearChangedLegs(x.stops,before);if(!favorite)for(const e of x.expenses)if(e.stop===p.id)e.stop="";},"已移除景點"));return;}
 if(k==="lookup"){const query=val(form,"name");if(!query)throw Error("請先輸入景點名稱");const local=publishedPlaces().filter(x=>hasCoords(x)&&(x.name+x.area).includes(query)).map(v=>({name:v.name,label:v.area+" · "+v.name,lat:v.lat,lng:v.lng}));const container=form.querySelector(".searchresults");container.textContent="正在查詢…";try{results=local.length?local:(await api("search",{id:S.id,query:query+" "+val(form,"area")})).items;}catch(err){container.textContent="";throw err;}if(!form.isConnected)return;container.innerHTML=results.length?results.map((r,i)=>'<button type="button" data-op="pick" data-index="'+i+'">'+ico("pin",15)+esc(r.label)+'</button>').join(""):"沒有相符地點，可填寫座標或地圖連結。";return;}
 if(k==="pick"){const r=results[Number(b.dataset.index)];form.elements.lat.value=r.lat;form.elements.lng.value=r.lng;form.querySelector(".searchresults").textContent="已帶入座標";recalc(form);}},
 onSubmit:async form=>{if(fromRecommendation&&favoriteId&&isScheduled(S.doc,S.doc.favorites.find(v=>v.id===favoriteId)))throw Error("這個推薦景點已加入行程");const q=currentPlace(form),url=val(form,"photoUrl");if(!favorite&&!existing&&q.key&&isScheduled(S.doc,q))throw Error("這個景點已加入行程");q.photo=await imageData(form.elements.photoFile.files[0])||url||currentPhoto;const id=spot?.id||uid();
 if(favorite){await update(x=>{const row={...q,id};if(existing&&p.recommendedBy)row.recommendedBy=p.recommendedBy;else if(!existing)row.recommendedBy=S.member;if(existing)x.favorites[x.favorites.findIndex(v=>v.id===id)]=row;else x.favorites.push(row);},"已儲存推薦景點");}else{const t=trial(form);if(form.elements.timeMode.value==="manual"&&!form.elements.arrive.value)throw Error("請填寫手動抵達時間");const row={...q,id,day:t.row.day,order:0,mode:t.row.mode,travel:t.row.travel,arrival:t.row.arrival,road:spot?.road||null};const sort=t.order.map(v=>v==="draft-preview"?id:v);context.U.day=row.day;await update(x=>{const before=legOrigins(x.stops);x.stops=x.stops.filter(v=>v.id!==id);x.stops.push(row);for(const v of x.stops)if(v.day===row.day&&sort.includes(v.id))v.order=(sort.indexOf(v.id)+1)*100;clearChangedLegs(x.stops,before,id);},"已儲存景點與行程時間");}}});
 if(f.elements.preset)loadDirectory().then(()=>{if(f.isConnected){const current=f.elements.preset.value;f.elements.preset.innerHTML=opts([["","自行填寫或選擇景點"],...sources()],current);}});
 if(f.elements.preset)f.elements.preset.onchange=()=>{const key=f.elements.preset.value;favoriteId=key.startsWith("f:")?key.slice(2):null;if(!key)return;const item=key.startsWith("f:")?d.favorites.find(t=>t.id===key.slice(2)):curatedPlace(key.slice(2));if(item)fill(f,item);};
 f.elements.link.addEventListener("change",()=>{const c=coordsFrom(f.elements.link.value);if(c){f.elements.lat.value=c.lat;f.elements.lng.value=c.lng;recalc(f);}});preview(f);
 if(!favorite){ordered(f,true);f.elements.arrive.value=timeInput(p.arrival);for(const k of ["mode","travel","lat","lng","placeOrder","stay","timeMode","offset"])f.elements[k].addEventListener("change",()=>recalc(f));f.elements.day.onchange=()=>{ordered(f);recalc(f);};f.elements.arrive.onchange=()=>{if(f.elements.arrive.value)f.elements.timeMode.value="manual";recalc(f);};f.elements.depart.onchange=()=>{const start=trial(f).data.arrive,end=parseClock(f.elements.depart.value);if(start==null||end==null){message("請先設定抵達時間，再修改離開時間");return;}f.elements.stay.value=(end-start%1440+1440)%1440;recalc(f);};recalc(f);}
}
function spotDetail(p,kind){if(!p)return;const d=S.doc,edit=canPlan(S.role);const r=kind==="stop"?schedule(d,p.day).find(v=>v.id===p.id):null;const f=kind==="favorite"?p:d.favorites.find(v=>samePlace(v,p));const scheduled=kind!=="stop"&&isScheduled(d,f||p);let body='<div class="detailpic">'+photo(p)+'</div><div class="detailtags"><span class="cat">'+esc(p.category)+'</span><span>'+ico("pin",14)+esc(p.area||"自訂景點")+'</span></div>'+ (p.note?'<p class="spotnote">'+esc(p.note)+'</p>':"")+'<div class="infotable">'+(r?'<div><small>安排時段</small><b>Day '+(p.day+1)+' · '+clock(r.arrive)+' – '+clock(r.depart)+'</b></div>':'')+'<div><small>停留時間</small><b>'+duration(p.stay)+'</b></div></div><div class="detailsactions">'+link(mapUrl(p),"景點地圖","map","btn")+link(navUrl(r?.prior,p),"開啟導航","nav","btn")+'</div>';
 if(kind==="catalog"){
   body+=tagList(p.tags)+(p.address?'<p class="formnote">'+ico("pin",15)+esc(p.address)+'</p>':"")+
     (p.tips?.length?'<section class="curated-tips"><h3>旅伴補充</h3>'+p.tips.map(t=>'<p>'+esc(t)+'</p>').join("")+'</section>':"");
 }else if(canInteract(S.role))body+='<div class="detailsactions">'+op("投稿到精選庫","nominate","compass")+'</div>';
 if(!edit&&canInteract(S.role)&&kind==="stop")body+='<div class="detailsactions">'+op("登記我的墊款","expense","wallet")+'</div>';
 if(canInteract(S.role)&&kind!=="favorite"){
   const recommend=f?'<span class="formnote">已列入必推景點</span>':op(kind==="catalog"?"推薦給這趟旅程":"推薦景點","save","heart");
   body+='<div class="detailsactions">'+recommend+(edit&&kind==="stop"?op("記錄景點花費","expense","wallet"):"")+'</div>';
 }
 const plan=scheduled?'<span class="scheduled-status">'+ico("check",15)+'已加入行程</span>':edit?op("加入行程","add","plus","btn primary"):"";
 const foot=kind==="stop"?(edit?op("編輯景點","edit","edit","btn primary"):""):(edit&&kind==="favorite"?op("編輯推薦","edit","edit"):"")+plan;
 modal(p.name,body,{foot,onOp:async k=>{
   if(k==="nominate"&&kind!=="catalog"){openDiscovery("curated-submit",p);return;}
   if(k==="save"&&kind==="catalog"){const added=await recommendPlace(p.key);okay(added?"已加入這趟旅程的必推景點":"這趟旅程已推薦過這個景點");return;}
   if(k==="edit"&&edit)placeForm({spot:p,favorite:kind==="favorite"});if(k==="add"&&edit&&!isScheduled(S.doc,f||p))placeForm({template:f||p});if(k==="expense")expenseForm(null,p.id);
   if(k==="save"&&canInteract(S.role)){
     if(f)return;
     await update(x=>{const q={};for(const key of ["key","name","area","note","category","stay","lat","lng","link","photo"])if(key in p)q[key]=p[key];x.favorites.push({...q,id:uid(),recommendedBy:S.member,...(kind==="stop"?{sourceStop:p.id}:{})});},"已加入必推景點");
   }
 }});
}
function legForm(id){const day=context.U.day,r=schedule(S.doc,day).find(s=>s.id===id);if(!r||!r.prior)return;let road=r.road||null;const f=modal("景點間交通",'<p class="pathnames">'+esc(r.prior.name)+' → '+esc(r.name)+'</p>'+field("交通方式",sel("mode",Object.entries(modes).map(([k,m])=>[k,m.name]),r.mode))+field("手動路程分鐘（選填）",inp("travel",r.travel??"","number",'min="0" max="10080" placeholder="留空自動估算"'))+'<div class="formcallout" id="leg-preview"></div>'+(canPlan(S.role)?op("取得道路路線與時間","road","route","btn small"):"")+'<div class="routecredits">路線運算 <a target="_blank" rel="noopener" href="https://routing.openstreetmap.de/about.html">FOSSGIS</a> · © <a target="_blank" rel="noopener" href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a target="_blank" rel="noopener" href="https://www.openstreetmap.org/fixthemap">修正地圖</a></div>'+link(navUrl(r.prior,r),"查看實際導航路線"),{submit:canPlan(S.role)?"套用交通時間":"",onOp:async(k,form)=>{if(k==="road"){const result=await api("road",{id:S.id,from:r.prior.id,to:r.id,mode:form.elements.mode.value});if(!form.isConnected)return;road=result.road;form.elements.travel.value="";calc();}},onSubmit:form=>update(x=>{const p=x.stops.find(v=>v.id===id);p.mode=val(form,"mode");p.road=road;p.travel=val(form,"travel")===""?null:Number(val(form,"travel"));},"已更新交通與後續行程")});function calc(){const d=clone(S.doc),p=d.stops.find(x=>x.id===id);p.mode=f.elements.mode.value;p.road=road;p.travel=f.elements.travel.value===""?null:Number(f.elements.travel.value);const row=schedule(d,day).find(x=>x.id===id);const route=roadFor(r.prior,p);const button=f.querySelector('[data-op="road"]');if(button)button.hidden=p.mode==="transit"||!hasCoords(r.prior)||!hasCoords(r);f.querySelector("#leg-preview").textContent=(p.travel!==null?"手動路程 ":route?"道路 "+(route.meters/1000).toFixed(1)+" 公里 · ":"距離估算 ")+duration(row.leg)+" · 抵達 "+clock(row.arrive)+(row.delay?"（原訂 "+clock(row.arrival??540)+"，已順延 "+duration(row.delay)+"）":row.arrive===null?"（待補路程時間）":row.arrival!=null?"（依原訂時間）":"")+(p.mode==="transit"?"。大眾運輸為概估，請以實際班次為準。":"");f.querySelector("a.linkbtn").href=navUrl(r.prior,p);}f.elements.mode.disabled=f.elements.travel.disabled=!canPlan(S.role);f.elements.mode.onchange=calc;f.elements.travel.oninput=calc;calc();}
function budgetForm(){modal("設定旅程預算",'<div class="formgrid">'+Object.entries(catNames).map(([k,l])=>field(esc(l)+"（NT$）",inp(k,S.doc.budget[k]/100,"number",'min="0" max="999999999" step="0.01" required'))).join("")+'</div>'+paragraph("各分類金額加總為整趟旅程的預算。"),{submit:"儲存預算",onSubmit:f=>update(d=>{for(const k of Object.keys(catNames))d.budget[k]=Math.round(Number(val(f,k))*100);},"預算已更新")});}
function expenseForm(e,stop=""){const d=S.doc,personal=!canPlan(S.role);if(!canInteract(S.role)||(e&&!canManageExpense(S.role,S.member,e)))return;const f=modal(e?(personal?"編輯我的墊款":"編輯花費"):personal?"登記我的墊款":"記錄花費",field("項目名稱",inp("title",e?.title||"","text",'required maxlength="120" placeholder="例如：民宿住宿費"'))+grid(field("實際金額（NT$）",inp("amount",e?e.amount/100:"","number",'required min="0.01" max="999999999.99" step="0.01" placeholder="0"')),field("日期",inp("date",e?.date||today(),"date","required")))+grid(field("費用分類",sel("category",Object.entries(catNames),e?.category||(stop?"ticket":"food"))),field("墊付者",personal?inp("payerName",d.members.find(m=>m.id===S.member)?.name||"我","text","readonly"):sel("payer",d.members.map(m=>[m.id,m.name]),e?.payer||S.member||d.members[0].id)))+field("關聯景點",sel("stop",[["","整體旅程"],...d.stops.map(p=>[p.id,"Day "+(p.day+1)+" · "+p.name])],e?.stop||stop))+'<div class="field"><span>參與分攤的旅伴</span><div class="checkgroup">'+d.members.map(m=>'<label><input type="checkbox" name="who" value="'+esc(m.id)+'" '+(!e||e.who.includes(m.id)?"checked":"")+'>'+esc(m.name)+'</label>').join("")+'</div></div>'+paragraph("金額由勾選的旅伴平均分攤，墊付金額會在結算時扣抵。"),{submit:"儲存花費",foot:e?op("刪除","delete","trash","dangerlink"):"",onOp:k=>{if(k==="delete")confirm("刪除花費","刪除「"+e.title+"」並重新計算分帳？",()=>update(x=>{x.expenses=x.expenses.filter(v=>v.id!==e.id);},"花費已刪除"));},onSubmit:f=>{const who=new FormData(f).getAll("who");if(!who.length)throw Error("請至少選擇一位參與分攤的旅伴");const row={id:e?.id||uid(),title:val(f,"title"),amount:Math.round(Number(val(f,"amount"))*100),date:val(f,"date"),category:val(f,"category"),payer:personal?S.member:val(f,"payer"),stop:val(f,"stop"),who};return update(x=>{if(e)x.expenses[x.expenses.findIndex(v=>v.id===e.id)]=row;else x.expenses.push(row);},"花費已記錄，分帳已更新");}});}
function memberForm(m){const d=S.doc;modal(m?"編輯旅伴":"新增旅伴",field("旅伴暱稱",inp("name",m?.name||"","text",'required maxlength="40" placeholder="輸入旅伴的名字"'))+(!m?paragraph("新增名單後，可在「分享旅程」產生這位旅伴的專屬連結。"):""),{submit:"儲存旅伴",foot:m&&m.id!==S.member?op("移除","delete","trash","dangerlink"):"",onOp:k=>{if(k==="delete"){if(d.expenses.some(e=>e.payer===m.id||e.who.includes(m.id))||d.tasks.some(t=>t.member===m.id))throw Error("請先調整此旅伴的籌備事項及花費紀錄，再移除名單");confirm("移除旅伴","移除「"+m.name+"」？",()=>update(x=>{x.members=x.members.filter(v=>v.id!==m.id);},"已更新旅伴名單"));}},onSubmit:f=>update(x=>{if(m)x.members.find(v=>v.id===m.id).name=val(f,"name");else x.members.push({id:uid(),name:val(f,"name"),color:x.members.length%8});},"已儲存旅伴")});}
function taskForm(t){modal(t?"編輯籌備項目":"新增籌備項目",field("籌備事項",inp("title",t?.title||"","text",'required maxlength="150" placeholder="例如：確認租車取車時間"'))+field("負責旅伴",sel("member",S.doc.members.map(m=>[m.id,m.name]),t?.member||S.member)),{submit:"儲存項目",foot:t?op("刪除","delete","trash","dangerlink"):"",onOp:k=>{if(k==="delete")confirm("刪除籌備項目","刪除「"+t.title+"」？",()=>update(x=>{x.tasks=x.tasks.filter(v=>v.id!==t.id);},"已刪除籌備項目"));},onSubmit:f=>update(x=>{const row={id:t?.id||uid(),title:val(f,"title"),member:val(f,"member"),done:t?.done||false};if(t)x.tasks[x.tasks.findIndex(v=>v.id===t.id)]=row;else x.tasks.push(row);},"已儲存籌備項目")});}
function itineraryText(){const d=S.doc,days=dailySchedules(d);return d.name+"｜"+d.start+" 起，共 "+d.days+" 天\n"+Array.from({length:d.days},(_,i)=>"\nDay "+(i+1)+" · "+dateText(d.start,i)+"\n"+days[i].map((p,j)=>clock(p.arrive)+"–"+clock(p.depart)+" "+p.name+"\n"+(p.note?p.note+"\n":"")+mapUrl(p)+(j?"\n導航 "+navUrl(p.prior,p):"")).join("\n")).join("\n");}
async function manageRoles(){
 const id=S.id;
 let rows=[];
 const form=modal("管理旅伴權限",paragraph(S.role==="owner"?"選擇旅伴的權限後按「套用」。編輯權限由旅程建立者指派與撤銷。":"可將其他旅伴切換為互動或唯讀。編輯權限由旅程建立者管理。")+'<div class="role-roster" aria-live="polite">正在讀取旅伴權限…</div>',{
   onOp:async(k,f,b)=>{
     if(k==="refresh"){await refresh();return;}
     if(k!=="set-role")return;
     const container=b.closest("[data-target]"),row=rows.find(r=>r.id===container.dataset.target);
     const role=container.querySelector("select").value;
     if(role===row.role)return;
     try {
       await api("set-role",{id,target:row.id,from:row.role,stamp:row.stamp,role,name:container.querySelector("input")?.value});
     } catch(e){if(f.isConnected&&[403,409].includes(e.status))await refresh();throw e;}
     if(f.isConnected){await refresh();context.toast("已更新"+row.name+"的權限");}
     await poll();
   }
 });
 async function refresh(){
   const data=await api("access-list",{id});if(!form.isConnected)return;rows=data.items;
   form.querySelector(".role-roster").innerHTML=rows.map(r=>{
     const choices=assignableRoles(S.role,r.role,r.self);
     const status=[r.self?"我":"",r.joined?"已加入":"尚未加入 · 需使用對應權限的邀請連結"].filter(Boolean).join(" · ");
     const label=r.name+"的權限",guest=r.guest&&choices.length?field("旅伴暱稱（升級時使用）",inp("guestName",r.name,"text",'maxlength="40"')):"";
     const controls=choices.length?'<div class="role-control"><select aria-label="'+esc(label)+'">'+opts(choices.map(v=>[v,roleNames[v]]),r.role)+'</select>'+op("套用","set-role","","btn small")+'</div>':'<span class="role-fixed">'+esc(r.isAdmin?"系統管理員":roleNames[r.role])+'</span>';
     return '<div class="role-row" data-target="'+esc(r.id)+'"><div class="role-person"><strong>'+esc(r.name)+'</strong><small>'+esc(status)+'</small></div>'+controls+guest+'</div>';
   }).join("");
   for(const select of form.querySelectorAll(".role-control select")){
     const row=rows.find(r=>r.id===select.closest("[data-target]").dataset.target);
     const sync=()=>{select.nextElementSibling.disabled=select.value===row.role;};
     select.onchange=sync;sync();
   }
 }
 try{await refresh();}catch(e){if(form.isConnected){form.querySelector(".role-roster").innerHTML=op("重新讀取","refresh","","btn");message(e.message);}}
}
const roleHelp={
 editor:"可以新增旅程、規劃行程、管理旅費與籌備事項、切換其他旅伴的互動或唯讀權限，也能修改、刪除及置頂所有旅伴留言與會合約定。",
 participant:"可以查看行程、推薦景點及投票、分享位置及勾選自己的籌備項目，也能新增、修改及刪除自己的留言、會合約定與墊款。",
 viewer:"可以查看行程、名單與旅費。旅伴留言、會合約定與即時位置僅向協作旅伴開放。"
};
function sharing(){const owner=S.role==="owner",id=S.id;let generated="";
 const body=owner?field("邀請權限",sel("role",["viewer","participant","editor"].map(k=>[k,roleNames[k]]),"viewer"))+'<p class="formnote role-hint">'+roleHelp.viewer+'</p><div class="target">'+field("對應的旅伴",sel("member",[["","一般唯讀訪客"],...S.doc.members.map(m=>[m.id,m.name+(S.member===m.id?"（我的其他裝置）":"")])],""))+'</div>'+paragraph("持連結者可加入這趟旅程，邀請有效七天。請將專屬旅伴連結傳給本人。")+op("產生邀請連結","generate","link","btn primary")+'<div class="shareout"></div><details class="details invites"><summary>管理已發出的邀請</summary><div class="invitelist">正在讀取…</div></details>':paragraph((S.guestCode?"你的訪客代號是 "+S.guestCode+"。":"")+"請由旅程建立者提供加入連結。你也可以複製完整行程文字分享給朋友。");
 const f=modal("分享旅程",body+'<div class="sharetext">'+ico("file",20)+'<div><b>分享行程文字</b><small>包含每日時間、景點與地圖連結</small></div>'+op("複製","text","copy","btn small")+'</div>',{onOp:async(k,form,b)=>{
 if(k==="generate"){const role=val(form,"role");const r=await api("invite",{id,role,member:val(form,"member")||null});if(!form.isConnected)return;generated=siteOrigin()+"/#invite="+r.token;form.querySelector(".shareout").innerHTML=field("這趟旅程的邀請連結",'<input readonly name="sharelink" value="'+esc(generated)+'">')+'<div class="detailsactions">'+op("複製連結","copy","copy","btn primary")+(navigator.share?op("傳送邀請","native","share"):"")+'</div>';await list(form);}
 else if(k==="copy")await copied(generated,form.elements.sharelink);else if(k==="text")await copied(itineraryText());else if(k==="native"){try{await navigator.share({title:S.doc.name,url:generated});}catch(e){if(e.name!=="AbortError")throw e;}}
 else if(k==="revoke"){const key=b.dataset.key;confirm("撤銷邀請","此連結及透過它加入的裝置將失去這趟旅程的存取權。名單和分帳紀錄會保留。",async()=>{await api("revoke",{id,key});sharing();context.toast("已撤銷邀請");});}
 }});
 async function list(form){const r=await api("invites",{id});if(!form.isConnected)return;form.querySelector(".invitelist").innerHTML=r.invites.length?r.invites.map(i=>'<div class="lineitem"><div><b>'+esc(roleNames[i.role]+(i.member?" · "+(S.doc.members.find(m=>m.id===i.member)?.name||"旅伴"):i.role==="viewer"?"":" · 新旅伴"))+'</b><small>'+i.joined+' 個裝置／帳號已加入 · '+(i.expires<Date.now()?"已到期":new Date(i.expires).toLocaleDateString("zh-TW")+" 到期")+'</small></div><button class="textbtn" type="button" data-op="revoke" data-key="'+esc(i.key)+'">撤銷</button></div>').join(""):paragraph("尚未發出邀請。");}
 if(owner){f.elements.role.onchange=()=>{f.querySelector(".role-hint").textContent=roleHelp[f.elements.role.value];f.elements.member.options[0].textContent=f.elements.role.value==="viewer"?"一般唯讀訪客":"新旅伴自行輸入暱稱";f.querySelector(".shareout").innerHTML="";generated="";};f.elements.member.onchange=()=>{f.querySelector(".shareout").innerHTML="";generated="";};list(f).catch(e=>{if(f.isConnected)f.querySelector(".invitelist").textContent=e.message;});}
}
async function join(token){const cancel=()=>{clearInvitation();if(!S.id)init(false);};const busy=modal("加入旅程",paragraph("正在確認旅程邀請…"),{onClose:cancel});
 try{const r=await api("invitation",{token});if(!busy.isConnected)return;const optionalName=r.role!=="viewer"&&!r.member;modal("加入「"+r.name+"」",paragraph("邀請身分為"+roleNames[r.role]+(r.member?"「"+r.member+"」":"")+"。"+roleHelp[r.role])+(!S.session?.signedIn?'<div class="directory-signin">'+signInLink("/#invite="+token)+'</div>':"")+(optionalName?field("你的暱稱",inp("name","","text",'required maxlength="40" placeholder="旅伴會看到這個名字"')):""),{submit:"加入旅程",onClose:cancel,onSubmit:async f=>{const result=await api("join",{token,name:optionalName?val(f,"name"):""});curr.onClose=null;clearInvitation();await context.switchRoom(result.id);context.toast("已加入旅程");}});}catch(e){if(busy.isConnected)modal("無法開啟邀請",paragraph(e.message),{foot:op("回到我的旅程","close","","btn primary"),onClose:cancel});}}
function gps(){if(S.role==="viewer"){modal("旅伴定位",paragraph("位置僅向已加入的協作旅伴顯示。"));return;}
 const active=G.watch!==null||G.busy;const f=modal("我的位置分享",'<div class="gpsintro"><span class="metric-icon mint">'+ico("locate",25)+'</span><div><b>'+esc(S.doc.members.find(m=>m.id===S.member)?.name||"我的裝置")+'</b><small>'+esc(active?"本裝置已開啟網頁定位":"本裝置尚未開啟網頁定位")+'</small></div></div>'+paragraph("同意後，同一旅程的協作旅伴可在地圖查看你的位置與更新時間。網頁保持前景時會持續更新，超過 15 分鐘的舊位置會從圖上隱藏。")+op(active?"停止網頁定位":"同意並開啟網頁定位",active?"stop":"start",active?"close":"locate",active?"btn":"btn primary")+
 '<details class="details"><summary>手機鎖屏時也分享位置</summary>'+paragraph("在自己的 iPhone 或 Android 安裝免費 OwnTracks，將模式設為 HTTP，填入下方的 HTTPS 網址，開啟 HTTP 驗證並填入帳號與專用密碼。允許背景定位後，手機會依系統排程更新。")+'<a class="textbtn" href="https://owntracks.org/booklet/guide/apps/" target="_blank" rel="noopener">OwnTracks 安裝說明</a><div class="detailsactions">'+op(G.native?"重設定位密碼":"建立我的定位密碼","native","link")+(G.native?op("停用背景定位","native-off","close"):"")+'</div><div class="nativeout"></div>'+paragraph("定位密碼七天有效。請只填入自己的 OwnTracks。")+'</details>',{onOp:async(k,form)=>{if(k==="start"){await startGeo();okay("已請求裝置定位");}
 if(k==="stop"){await stopGeo();closeDialog();}if(k==="native"){const r=await api("geo-start",{id:S.id,kind:"native"});G.native=true;context.render();if(!form.isConnected)return;const url=location.origin+"/api/tracker";form.querySelector(".nativeout").innerHTML=field("OwnTracks HTTP URL",'<input readonly name="nativeurl" value="'+esc(url)+'">')+op("複製網址","copy","copy")+field("HTTP 帳號",'<input readonly value="roam">')+field("定位密碼",'<input readonly type="password" autocomplete="off" name="nativepass">')+op("複製密碼","copy-pass","copy")+op("停用這組定位密碼","native-off","close");form.elements.nativepass.value=r.token;}
 if(k==="copy")await copied(form.elements.nativeurl.value,form.elements.nativeurl);if(k==="copy-pass")await copied(form.elements.nativepass.value,form.elements.nativepass);if(k==="native-off"){await api("geo-stop",{id:S.id,kind:"native"});await locations();G.native=false;gps();context.toast("已停止背景定位，定位憑證已失效");}}});}
function openDiscovery(action,source=null){
 return discoveryDialog(action,source,{modal,op,done:okay,notify:context.toast,render:context.render});
}
async function installJournal() {
 const result=await offerInstallation();
 if(result!=="instructions")return;
 const {steps,ios}=installInstructions();
 const note=ios&&!S.session?.signedIn?paragraph("若已匿名加入旅程，從主畫面開啟後如看不到行程，可貼上對應自己旅伴身分的邀請連結。"):"";
 const list='<ol class="install-steps">'+steps.map(step=>'<li>'+esc(step)+'</li>').join("")+'</ol>';
 modal("安裝旅途手帳",list+note,{foot:op("知道了","close","","btn primary")});
}
export function dialog(a,id,ctx){context=ctx;
 if(a==="install-app")return installJournal();
 if(["curated-submit","curated-mine","curated-queue"].includes(a)){openDiscovery(a);return;}
 if(["edit-trip","new-stop","fav-add","catalog-add","remove-favorite","budget-form","member","task","manage-roles"].includes(a)&&!canPlan(S.role))return;
 if(a==="admin-member"&&S.session?.isAdmin){
   const self=S.member;
   modal("加入旅伴名單",field("你的旅伴暱稱",inp("name","","text",'required maxlength="40"')),{submit:"加入名單",onSubmit:f=>update(d=>{
     if(!d.members.some(m=>m.id===self))d.members.push({id:self,name:val(f,"name"),color:d.members.length%8});
   },"已加入旅伴名單")});return;
 }
 if(a==="new-favorite"&&!canInteract(S.role))return;
 if(a==="edit-post"||a==="delete-post"){if(ctx.U.view==="chat")managePost(a,id,{modal,field,inp,op,okay,day:ctx.U.day});return;}
 if(a.startsWith("compose-")){if(canInteract(S.role))compose(a.slice(8),{modal,field,inp,op,okay,day:ctx.U.day});return;}
 if(a==="join-link")inviteEntry();else if(a==="new-trip")tripForm(true);else if(a==="rooms")rooms();else if(a==="edit-trip")tripForm(false);else if(a==="new-stop")placeForm();else if(a==="new-favorite")placeForm({favorite:true});
 else if(a==="spot")spotDetail(S.doc.stops.find(p=>p.id===id),"stop");else if(a==="fdetail")spotDetail(S.doc.favorites.find(p=>p.id===id),"favorite");else if(a==="catalog")spotDetail(curatedPlace(id),"catalog");
 else if(a==="fav-add"||a==="catalog-add"){const p=a==="fav-add"?S.doc.favorites.find(p=>p.id===id):curatedPlace(id);if(p&&!isScheduled(S.doc,p))placeForm({template:p});}
 else if(a==="remove-favorite"){const p=S.doc.favorites.find(x=>x.id===id);if(!p)return;confirm("移除推薦","將「"+p.name+"」從推薦清單移除？",()=>update(d=>{d.favorites=d.favorites.filter(x=>x.id!==id);},"已移除推薦"));}
 else if(a==="manage-roles")manageRoles();else if(a==="leg")legForm(id);else if(a==="expense")expenseForm(S.doc.expenses.find(p=>p.id===id));else if(a==="budget-form")budgetForm();else if(a==="member")memberForm(S.doc.members.find(p=>p.id===id));else if(a==="task")taskForm(S.doc.tasks.find(p=>p.id===id));else if(a==="share")sharing();else if(a==="join")join(id);else if(a==="gps")gps();
 else if(a==="sync"){const conflict=!!S.conflict;modal("同步狀態",'<div class="formcallout">'+esc(S.storageFailed?"裝置空間不足，部分離線資料或編輯紀錄可能無法保存":S.sync)+'</div>'+paragraph(conflict?S.conflict+"。可保留旅伴已同步的版本，再重新編輯這一筆。":"連線時會自動儲存並讀取旅伴的更新；暫時斷線時，這台裝置會保留待送出的變更。"),{submit:conflict?"採用已同步版本":"重新同步",onSubmit:async()=>{if(conflict)await discardConflict();else{await flush();await poll();}okay(S.sync);}});}
}
