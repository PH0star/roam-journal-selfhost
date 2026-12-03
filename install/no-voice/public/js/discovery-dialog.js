import {S,api} from "./store.js";
import {blankPlace,categories,uid,mapUrl,duration,samePlace,hasCoords} from "./model.js";
import {publicFields,statusNames,possibleMatch,matchesQuery} from "./curated-places.js";
import {loadDirectory,directoryLoadError,publishedPlaces,tagList} from "./discovery.js";
import {canInteract} from "./permissions.js";
import {esc,ico,opts,photo,link,empty} from "./ui.js";

const modes={new:"投稿景點",mine:"我的投稿",queue:"審核投稿"};
const textInput=(name,value,max,required=false)=>'<input name="'+name+'" value="'+esc(value)+'" maxlength="'+max+'" '+(required?'required':'')+'>';
const longText=(name,value,max,required=false)=>'<textarea name="'+name+'" rows="3" maxlength="'+max+'" '+(required?'required':'')+'>'+esc(value)+'</textarea>';
const label=(caption,control)=>'<label class="field"><span>'+esc(caption)+'</span>'+control+'</label>';
const grid=(...fields)=>'<div class="formgrid">'+fields.join("")+'</div>';
const note=s=>'<p class="formnote">'+esc(s)+'</p>';
const rowButton=(caption,op,id,cls="btn small")=>'<button type="button" class="'+cls+'" data-op="'+esc(op)+'" data-key="'+esc(id)+'">'+esc(caption)+'</button>';
function draft(source=null){
 const p=blankPlace();
 if(source)for(const k of ["name","area","category","stay"])p[k]=source[k];
 return {requestId:uid(),source,place:{...p,address:"",tags:[]}};
}
export function publicPreview(p){
 const details=[["地區",p.area],["類型",p.category],["建議停留",duration(p.stay)],["地址",p.address],["座標",hasCoords(p)?p.lat+"，"+p.lng:""]];
 return '<section class="public-preview">'+(p.photo?'<div class="review-photo">'+photo(p)+'</div>':"")+'<h3>'+esc(p.name)+'</h3><p class="public-reason">'+esc(p.note)+'</p>'+tagList(p.tags)+
  '<dl>'+details.filter(([,v])=>v).map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join("")+'</dl>'+
  (p.link?'<div class="review-map">'+link(p.link,"檢視投稿地圖連結","map","textbtn")+'</div>':"")+
  (p.photo&&!p.photo.startsWith("/assets/")?link(p.photo,"檢視圖片來源","image","textbtn"):"")+'</section>';
}
function formFields(item,index,multiple){
 const p=item.place,number=(name,value,attributes)=>'<input name="'+name+'" type="number" value="'+esc(value??"")+'" '+attributes+'>';
 const coords=grid(label("緯度",number("lat",p.lat,'step="any" min="-90" max="90"')),label("經度",number("lng",p.lng,'step="any" min="-180" max="180"')));
 const placesOptional=label("公開地址",textInput("address",p.address,200))+label("地圖連結",textInput("link",p.link,2000))+coords+label("可共用的縮圖網址",textInput("photo",p.photo,2000));
 return '<fieldset data-entry="'+index+'" class="submission-entry">'+(multiple?'<legend>'+esc(p.name||"景點 "+(index+1))+'</legend>':'<legend class="sr-only">投稿內容</legend>')+
   label("景點名稱",textInput("name",p.name,100,true))+
   grid(label("縣市・鄉鎮或地區",textInput("area",p.area,140,true)),label("景點類型",'<select name="category">'+opts(categories.map(c=>[c,c]),p.category)+'</select>'))+
   label("推薦理由",longText("note",p.note,600,true))+
   grid(label("特色標籤（以逗號分隔）",textInput("tags",p.tags.join("、"),170)),label("建議停留分鐘",number("stay",p.stay,'min="0" max="1440" required')))+
   '<details class="details"><summary>地址、地圖與縮圖（選填）</summary>'+
   (item.source&&(hasCoords(item.source)||/^https:\/\//i.test(item.source.link))?rowButton("帶入原景點的地圖資料","copy-map",index):"")+
   placesOptional+'</details></fieldset>';
}
function readEntries(f,items){
 return [...f.querySelectorAll("[data-entry]")].map((el,i)=>{
   const value=k=>el.querySelector('[name="'+k+'"]').value.trim(),number=k=>value(k)===""?null:Number(value(k));
   const place=publicFields({name:value("name"),area:value("area"),category:value("category"),note:value("note"),stay:number("stay"),address:value("address"),
     tags:value("tags").split(/[,，、\n]+/u).map(t=>t.trim()).filter(Boolean),lat:number("lat"),lng:number("lng"),link:value("link"),photo:value("photo")});
   return {...items[i],place};
 });
}
function compose(items,kit){
 const {modal,op}=kit;
 const choose=S.doc&&items.length===1&&!items[0].source&&!items[0].revision;
 const body=(choose?'<div class="nominate-from">'+op("從本旅程選取景點","sources","listplus")+'</div>':"")+
   note("填寫可供其他旅程使用的資訊。推薦理由請用自己的話說明。")+
   items.map((item,i)=>formFields(item,i,items.length>1)).join("");
 modal(items[0].revision?"修改退回的投稿":modes.new,body,{wide:true,submit:"預覽投稿",onSubmit:f=>preview(readEntries(f,items),kit),onOp:(action,f,b)=>{
   if(action==="sources"){chooseSources(kit);return;}
   if(action==="copy-map"){
     const i=Number(b.dataset.key),p=items[i].source,group=f.querySelector('[data-entry="'+i+'"]');
     if(hasCoords(p)){group.querySelector('[name="lat"]').value=p.lat;group.querySelector('[name="lng"]').value=p.lng;}
     if(/^https:\/\//i.test(p.link))group.querySelector('[name="link"]').value=p.link;
   }
 }});
}
function chooseSources(kit){
 const {modal,op}=kit;
 const choices=[];
 for(const [kind,items] of [["行程",S.doc.stops],["必推",S.doc.favorites]]){
   for(const p of items){
     const match=choices.find(x=>samePlace(x.place,p));
     if(match){if(!match.labels.includes(kind))match.labels.push(kind);continue;}
     choices.push({place:p,labels:[kind]});
   }
 }
 const select=(p,i,labels)=>'<label class="nominate-option"><input type="checkbox" name="selected" value="'+i+'"><span><strong>'+esc(p.name)+'</strong><small>'+esc([p.area,...labels].filter(Boolean).join(" · "))+'</small></span></label>';
 const body=note("勾選這趟旅程的行程或必推景點，再逐筆填寫公開的推薦理由。每次最多可選 20 個。")+
   (choices.map(({place,labels},i)=>select(place,i,labels)).join("")||empty("pin","這趟旅程還沒有可選取的景點"));
 modal("從本旅程選取景點",body,{submit:choices.length?"填寫投稿":"",foot:op("自行填寫","new","edit"),onOp:()=>compose([draft()],kit),onSubmit:f=>{
   const ids=new FormData(f).getAll("selected");
   if(!ids.length||ids.length>20)throw Error("請選擇 1 到 20 個景點");
   compose(ids.map(i=>draft(choices[Number(i)].place)),kit);
 }});
}
function preview(items,kit){
 const {modal,op,done}=kit,id=S.id,scope=S.session?.scope;
 modal("預覽投稿",note("上架後，其他旅程的旅伴可以看到下方內容。旅程名稱、旅伴資料與私人行程備註留在原旅程。")+items.map(i=>publicPreview(i.place)).join(""),{
   submit:"送出審核",foot:op("返回修改","edit","edit"),onOp:()=>compose(items,kit),onSubmit:async f=>{
     if(S.id!==id||S.session?.scope!==scope)throw Error("旅程已切換，請重新開啟投稿");
     const first=items[0];
     if(first.revision)await api("curated-resubmit",{id,requestId:first.requestId,revision:first.revision,place:first.place});
     else await api("curated-submit",{id,items:items.map(({requestId,place})=>({requestId,place}))});
     if(f.isConnected)done("已送出 "+items.length+" 筆投稿，可在「我的投稿」查看進度");
   }});
}
async function listSubmissions(queue,kit){
 const {modal,op}=kit,action=queue?"curated-queue":"curated-mine",title=queue?modes.queue:modes.mine,id=S.id;
 let next=null,items=[];
 const form=modal(title,'<div class="review-list" aria-live="polite">正在讀取投稿…</div>',{
   foot:(S.session?.isAdmin&&!S.doc?op("瀏覽已上架景點","library","compass"):"")+op("投稿景點","new","plus"),onOp:async(k,f,b)=>{
     if(k==="more"){await load(false);return;}
     if(k==="retry"){await load(true);return;}
     if(k==="new"){compose([draft()],kit);return;}
     if(k==="library"){await adminLibrary(kit);return;}
     const entry=items.find(e=>e.id===b.dataset.key);if(!entry)return;
     if(k==="review")await reviewForm(entry,kit);
     if(k==="detail")modal("投稿內容",publicPreview(entry.place)+note(statusNames[entry.status]+(entry.feedback?" · "+entry.feedback:"")),{foot:op("回到我的投稿","back"),onOp:()=>listSubmissions(false,kit)});
     if(k==="revise")compose([{requestId:entry.id,place:entry.place,revision:entry.revision}],kit);
   }});
 async function load(reset){
   const box=form.querySelector(".review-list");
   try{
     const data=await api(action,{id,before:reset?null:next});
     if(!form.isConnected)return;
     items=reset?data.items:[...items,...data.items];next=data.next;
     box.innerHTML=(items.map(e=>'<article class="submission-row"><div><strong>'+esc(e.place.name)+'</strong><small>'+esc(e.place.area+" · "+new Date(e.updated).toLocaleDateString("zh-TW"))+'</small></div><span class="submission-status '+e.status+'">'+statusNames[e.status]+'</span>'+
       (e.feedback?'<p>'+esc(e.feedback)+'</p>':"")+'<div class="submission-options">'+(queue?rowButton("檢視與審核","review",e.id):rowButton("查看內容","detail",e.id)+(e.status==="returned"?rowButton("修改再送審","revise",e.id):""))+'</div></article>').join("")||
       empty(queue?"checkcircle":"file",queue?"目前沒有待審核投稿":"還沒有投稿紀錄"))+(next?op("載入更多","more"):"");
   }catch(err){if(form.isConnected)box.innerHTML=note(err.message)+op("重新讀取","retry","refresh");}
 }
 await load(true);
}
async function reviewForm(entry,kit){
 const {modal,op,notify,render}=kit;
 const busy=modal("審核投稿",note("正在比對已上架的精選景點…"));
 await loadDirectory(true);if(!busy.isConnected)return;
 if(directoryLoadError()){
   modal("審核投稿",note(directoryLoadError()),{foot:op("回到審核清單","back")+op("重新比對景點","retry","refresh"),onOp:k=>k==="retry"?reviewForm(entry,kit):listSubmissions(true,kit)});
   return;
 }
 const all=publishedPlaces(),similar=all.filter(p=>possibleMatch(p,entry.place));
 const alternatives=[...similar,...all.filter(p=>!similar.includes(p))];
 const choices=[["publish","上架為新景點"],["merge","合併到已上架景點"],["return","退回補件"]];
 const near=similar.length?'<div class="match-notice"><strong>'+ico("pin",16)+'可能是同一個地點</strong>'+similar.map(p=>'<div>'+esc(p.name+" · "+p.area)+'</div>').join("")+'</div>':"";
 const form=modal("審核「"+entry.place.name+"」",publicPreview(entry.place)+near+
   label("審核結果",'<select name="decision" required>'+opts([["","請選擇處理方式"],...choices],"")+'</select>')+
   '<div data-merge hidden>'+label("選擇合併景點",'<select name="target">'+opts([["","請選擇景點"],...alternatives.map(p=>[p.key,p.name+" · "+p.area])],"")+'</select>')+
   '<div data-target-preview></div>'+note("合併會保留原景點資料，補上新的推薦理由、標籤及原本空白的地址。")+'</div>'+
   '<div data-return hidden>'+label("退回原因",longText("feedback","",400))+'</div>',{
     submit:"確認審核結果",foot:op("回到審核清單","back"),onOp:()=>listSubmissions(true,kit),
     onSubmit:async f=>{
       const decision=f.elements.decision.value;
       await api("curated-review",{id:S.id,requestId:entry.id,revision:entry.revision,decision,target:f.elements.target.value,feedback:decision==="return"?f.elements.feedback.value:""});
       await loadDirectory(true);render();
       if(!f.isConnected)return;
       notify(({publish:"景點已上架",merge:"投稿已合併至原景點",return:"已退回投稿並附上原因"})[decision]);
       await listSubmissions(true,kit);
     }});
 const fields=form.elements;
 fields.decision.onchange=()=>{
   const decision=fields.decision.value;
   form.querySelector("[data-merge]").hidden=decision!=="merge";fields.target.required=decision==="merge";
   form.querySelector("[data-return]").hidden=decision!=="return";fields.feedback.required=decision==="return";
 };
 fields.target.onchange=()=>{
   const p=all.find(p=>p.key===fields.target.value);
   form.querySelector("[data-target-preview]").innerHTML=p?publicPreview(p)+link(mapUrl(p),"核對原景點位置","map","textbtn"):"";
 };
}
async function adminLibrary(kit){
 const {modal,op}=kit,form=modal("已上架精選景點",label("搜尋精選景點",textInput("query","",140))+'<div class="published-library"></div>',{
   foot:op("回到審核清單","back"),onOp:()=>listSubmissions(true,kit)});
 await loadDirectory(true);if(!form.isConnected)return;
 const draw=()=>{form.querySelector(".published-library").innerHTML=publishedPlaces().filter(p=>matchesQuery(p,form.elements.query.value)).map(publicPreview).join("")||empty("compass","沒有符合的景點");};
 form.elements.query.oninput=draw;draw();
}
export function discoveryDialog(action,source,kit){
 if(!canInteract(S.role)&&!S.session?.isAdmin)return;
 if(action==="curated-submit")return compose([draft(source)],kit);
 if(action==="curated-mine")return listSubmissions(false,kit);
 if(action==="curated-queue"&&S.session?.isAdmin)return listSubmissions(true,kit);
}
