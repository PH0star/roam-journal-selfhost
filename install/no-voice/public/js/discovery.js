import {S,api,flush,poll,change} from "./store.js";
import {seedPlaces,matchesQuery,normalizePlaceText,regionOf,tripPlace} from "./curated-places.js";
import {samePlace,isScheduled,categories} from "./model.js";
import {canInteract,canPlan} from "./permissions.js";
import {esc,ico,act,btn,photo,empty,opts} from "./ui.js";

let active;
const scope=()=>[S.session?.scope,S.session?.isAdmin,S.id,S.role].join("/");
function state(){
 const key=scope();
 if(active?.key!==key)active={key,items:seedPlaces,loaded:0,flight:null,error:"",region:"",category:"",tag:"",query:""};
 return active;
}
export const directoryLoadError=()=>state().error;
export const publishedPlaces=()=>state().items;
export const curatedPlace=key=>publishedPlaces().find(p=>p.key===key);
export async function loadDirectory(force=false){
 const cache=state();
 if(cache.flight)return cache.flight;
 if(!force&&Date.now()-cache.loaded<60000)return;
 cache.flight=(async()=>{
   try{
     const entries=new Map();let after=null;
     do{
       const result=await api("curated-list",{id:S.id,after});
       if(cache.key!==scope())return;
       for(const place of result.items)entries.set(place.key,place);
       after=result.next;
     }while(after);
     cache.items=[...entries.values()];cache.error="";
   }catch(err){
     cache.error=err.message;
   }finally{cache.loaded=Date.now();cache.flight=null;}
 })();
 return cache.flight;
}
export function syncDirectory(render){
 const cache=state();
 if(!cache.flight&&Date.now()-cache.loaded>=60000)loadDirectory().then(()=>{if(cache.key===scope())render();});
}
export function discoveryActions(){
 const contribute=canInteract(S.role)||S.session?.isAdmin;
 if(!contribute)return "";
 return '<div class="discover-actions">'+(S.session?.isAdmin?btn("審核投稿","task","curated-queue"):"")+
   btn("我的投稿","file","curated-mine")+btn("投稿景點","plus","curated-submit","","btn primary")+'</div>';
}
export function discoveryFilters(){
 const c=state(),regions=[...new Set(c.items.map(p=>regionOf(p.area)).filter(Boolean).map(v=>v.replaceAll("台","臺")))].sort((a,b)=>a.localeCompare(b,"zh-TW"));
 const tags=[...new Set(c.items.flatMap(p=>p.tags||[]))].sort((a,b)=>a.localeCompare(b,"zh-TW"));
 const select=(id,title,list,key)=>'<label><span>'+title+'</span><select id="catalog-'+id+'">'+opts([["","全部"+title],...list.map(v=>[v,v])],c[key])+'</select></label>';
 return '<div class="discover-filters"><label class="search">'+ico("search",17)+'<input id="catalog-search" value="'+esc(c.query)+'" placeholder="搜尋景點、地區或特色" aria-label="搜尋精選景點"></label>'+
  select("region","地區",regions,"region")+select("category","類型",categories,"category")+select("tag","標籤",tags,"tag")+'</div>';
}
export function filterDirectory(control){
 const key={"catalog-search":"query","catalog-region":"region","catalog-category":"category","catalog-tag":"tag"}[control.id];
 if(!key)return false;
 state()[key]=control.value;
 const list=document.getElementById("discovery-results");if(list)list.innerHTML=discoveryResults();
 return true;
}
export function discoveryResults(){
 const c=state(),list=c.items.filter(p=>matchesQuery(p,c.query)&&(!c.region||normalizePlaceText(regionOf(p.area))===normalizePlaceText(c.region))&&(!c.category||p.category===c.category)&&(!c.tag||p.tags?.includes(c.tag)));
 const notice=c.error?'<div class="catalog-notice" role="status">'+esc(c.error)+'，目前顯示可用的精選景點。'+btn("重新整理","refresh","curated-refresh","","textbtn")+'</div>':"";
 const cards=list.map(p=>{
   const saved=S.doc?.favorites.some(f=>samePlace(f,p));
   const recommended=saved?'<span class="scheduled-status">'+ico("check",15)+'已推薦給本團</span>':S.id&&canInteract(S.role)?btn("推薦給這趟旅程","heart","curated-recommend",p.key,"btn small"):"";
   const planned=S.doc&&isScheduled(S.doc,p)?'<span class="scheduled-status">'+ico("check",15)+'已加入行程</span>':S.id&&canPlan(S.role)?btn("加入行程","plus","catalog-add",p.key,"btn small"):"";
   return '<article class="placecard discovery-card"><button class="placepic" '+act("catalog",p.key)+' aria-label="查看'+esc(p.name)+'">'+photo(p)+'</button><div class="placebody"><span class="cat">'+esc(p.category)+'</span><h3><button class="catalog-title" '+act("catalog",p.key)+'>'+esc(p.name)+'</button></h3><p>'+ico("pin",14)+esc(p.area)+'</p><p class="catalog-note">'+esc(p.note)+'</p>'+tagList(p.tags)+'<div class="place-actions">'+recommended+planned+'</div></div></article>';
 }).join("");
 return notice+'<p class="catalog-count" role="status">'+esc(list.length+' 個精選景點')+'</p><div class="placegrid">'+(cards||empty("compass","找不到符合條件的景點",btn("清除篩選","","curated-clear")))+'</div>';
}
export const tagList=tags=>tags?.length?'<div class="catalog-tags">'+tags.map(t=>'<span>'+esc(t)+'</span>').join("")+'</div>':"";
export function clearFilters(){Object.assign(state(),{query:"",region:"",category:"",tag:""});}
export async function recommendPlace(key){
 if(!S.id||!canInteract(S.role))throw Error("需有旅程互動權限才能推薦");
 const trip=S.id,member=S.member,p=curatedPlace(key);
 if(!p)throw Error("找不到這個精選景點");
 if(S.doc.favorites.some(f=>samePlace(f,p)))return false;
 await flush();
 if(trip!==S.id||member!==S.member||!canInteract(S.role)||S.conflict)throw Error("請先確認目前旅程與同步狀態");
 try{
   const r=await api("curated-recommend",{id:trip,key});
   if(S.id===trip)await poll();
   return r.added;
 }catch(e){
   if(!e.offline||S.id!==trip||member!==S.member||!canInteract(S.role))throw e;
   await change(d=>{
     const favorite="discovery-"+p.key;
     if(!d.favorites.some(f=>f.id===favorite||samePlace(f,p)))d.favorites.push({...tripPlace(p),id:favorite,recommendedBy:member});
   });
   return true;
 }
}
