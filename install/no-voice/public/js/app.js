import {canPlan,canInteract,canCheckTask,canManageExpense,roleNames} from "./permissions.js";
import {reorderDay,distanceKm,dailySchedules,isScheduled,rankedFavorites,categorySpending} from "./model.js";
import {wireReordering} from "./reorder.js";
import {mountConversation,leaveConversation,refreshFeed,conversationPage,playVoice,pinPost,changeFeedPage} from "./conversation.js";
import {schedule,modes,catNames,clock,duration,money,totalBudget,totalSpent,dateText,settle,navUrl,mapUrl,hasCoords,roadFor} from "./model.js";
import {S,api,read,observe,init,change,openRoom,poll,refreshList,pendingLocalTrips,historyStatus,applyHistory,voteFor,votePending} from "./store.js";
import {esc,ico,act,btn,ib,photo,avatar,empty,link,categoryIcon,opts,signInLink} from "./ui.js";
import {TripMap} from "./map.js";
import {G,locations,wireGeo,switchGeo} from "./geo.js";
import {discoveryActions,discoveryFilters,discoveryResults,filterDirectory,clearFilters,loadDirectory,syncDirectory,recommendPlace} from "./discovery.js";
import {dialog,closeDialog} from "./dialogs.js";
import {isInstalled} from "./pwa.js";

import {protectJournalTab} from "./device-data.js";
await protectJournalTab();
const views={overview:["旅程總覽","overview"],itinerary:["行程規劃","route"],map:["路線地圖","map"],budget:["旅費管理","wallet"],team:["旅伴與籌備","members"],chat:["旅伴互動","message"],saved:["必推景點","save"]};
const app=document.getElementById("app"),toastEl=document.getElementById("toast");
export const U={view:"overview",day:0,allMap:false,menu:false,favTab:"saved",query:"",adjust:false,budgetTab:"expenses",teamFilter:"all",map:null,mapKey:"",container:null};
let noteTimer=0,lastRoom="",lastIdentity="",renderFrame=0,initializing=true;
export function toast(m){toastEl.textContent=m;toastEl.classList.add("on");clearTimeout(noteTimer);noteTimer=setTimeout(()=>toastEl.classList.remove("on"),3600);}
const edit=()=>!!S.id&&canPlan(S.role),interact=()=>canInteract(S.role)&&!!S.id;
let gestures, chatKey="";
const who=id=>S.doc.members.find(m=>m.id===id)||{name:"旅伴",color:0};
function nav(v){
 const catalogTab=v==="explore"||v==="saved";
 const active=catalogTab?U.view==="saved"&&U.favTab===v:U.view===v;
 const [title,icon]=v==="explore"?["探索景點","compass"]:v==="saved"?["推薦清單","save"]:views[v];
 return '<button class="navitem '+(active?"active":"")+'" '+act(catalogTab?"fav-tab":"view",v)+(v==="explore"?' aria-label="開啟探索景點"':'')+(active?' aria-current="page"':'')+'>'+ico(icon,20)+'<span>'+title+'</span>'+(v==="saved"?'<small>'+S.doc.favorites.length+'</small>':'')+'</button>';
}
function installEntry(style) {
 return '<button type="button" class="'+style+' pwa-install" '+act("install-app")+(isInstalled()?' hidden':'')+'>'+ico("mobile",18)+'<span>安裝自遊行</span></button>';
}
function sidebar(){return '<aside class="side '+(U.menu?'show':'')+'"><div class="brand"><img src="/favicon.svg?v=freeway" alt=""><div><strong>自遊行</strong><span>FREEWAY</span></div></div><div class="navgroup"><div class="navlabel">旅程工作區</div>'+["overview",...(edit()?["itinerary"]:[]),"map","budget","team",...(interact()?["chat"]:[])].map(nav).join("")+'</div><div class="navgroup secondary"><div class="navlabel">必推景點</div>'+nav("saved")+nav("explore")+'</div>'+installEntry("navitem")+'<button class="room-switch" '+act("rooms")+'><span class="roomicon">'+ico("bag",20)+'</span><span><small>目前旅程 · '+esc(S.session?.isAdmin?"系統管理員":roleNames[S.role])+'</small><b>'+esc(S.doc.name)+'</b></span>'+ico("chevs",15)+'</button></aside>'+(U.menu?'<button aria-label="關閉選單" class="shroud" '+act("menu")+'></button>':'');}
function historyButtons(){
 if(!edit()||U.view!=="itinerary")return "";
 const state=historyStatus();
 const buttons=[["undo","復原","Ctrl+Z / ⌘Z"],["redo","重做","Ctrl+Shift+Z / ⌘⇧Z"]];
 return '<div role="group" aria-label="編輯紀錄" class="edit-history">'+buttons.map(([direction,label,keys])=>{
   const target=state[direction],title=target?label+"「"+target+"」 · "+keys:"尚無可"+label+"的編輯";
   return '<button type="button" '+act(direction)+' aria-label="'+label+'" title="'+esc(title)+'" '+(target?'':'disabled')+'>'+
     ico(direction,17)+'<span>'+label+'</span></button>';
 }).join("")+'</div>';
}
async function runHistory(direction){
 if(!edit()||U.view!=="itinerary")return;
 const trip=S.id,label=await applyHistory(direction);
 if(label&&S.id===trip)toast((direction==="undo"?"已復原":"已重做")+"「"+label+"」");
}
function header(){const sync=S.storageFailed?"裝置空間不足":S.sync;return '<header class="topbar"><div class="crumb">'+ib("開啟選單","menu","menu","","mobile-menu iconbtn")+'<button '+act("rooms")+'>'+ico("switch",17)+'<span>'+(S.session?.isAdmin?"旅程管理":"我的旅程")+'</span></button>'+ico("right",13)+'<b>'+(U.view==='saved'&&U.favTab==='explore'?'探索景點':views[U.view][0])+'</b></div><div class="topactions"><button class="sync '+(S.sync.includes("離線")||S.conflict?'warn':'')+'" '+act("sync")+' title="'+esc(sync)+'">'+ico(S.sync.includes("離線")?"off":"cloud",17)+'<span>'+esc(sync)+'</span></button>'+btn("分享旅程","share","share","","btn primary sharetop")+'</div></header>';}
function hero(){const d=S.doc;const src=d.cover||"/assets/hero.webp";return '<section class="hero" aria-label="旅程封面"><img class="herophoto" src="'+esc(src)+'" alt="山海旅行封面"><div class="heroshade"></div><div class="herotext"><div class="eyeloc">'+ico("pin",15)+esc(d.region||"旅行目的地未設定")+'</div><h1>'+esc(d.name)+'</h1><div class="herometa"><span>'+ico("calendar",17)+esc(dateText(d.start,0,"full")+' — '+dateText(d.start,d.days-1,"full").replace(/^\d{4}\./,""))+'</span><i></i><button '+act("view","team")+'>'+ico("members",18)+d.members.length+' 位旅伴</button></div></div>'+(edit()?btn("編輯旅程","edit","edit-trip","","heroedit"):'')+'</section>';}
function stats(){const d=S.doc;const metrics=[["calendar","mint","行程天數",d.days,"天","itinerary"],["pin","apricot","規劃景點",d.stops.length,"個","map"],["wallet","gold","旅程預算",money(totalBudget(d)),"","budget"],["receipt","lavender","實際花費",money(totalSpent(d)),"","budget"]];
 return '<div class="metrics">'+metrics.map(([icon,color,label,val,unit,v],i)=>'<button class="metric" '+(v==="itinerary"&&!edit()?act("show-days"):act("view",v))+'><span class="metric-icon '+color+'">'+ico(icon,22)+'</span><span class="metricbody"><small>'+label+'</small><b>'+(i>=2?'<em>NT$</em>':'')+val+(unit?'<em class="unit">'+unit+'</em>':'')+'</b></span></button>').join("")+'</div>';}
function dayTabs(){const d=S.doc;return '<div class="daytabs" role="group" aria-label="選擇行程日期">'+Array.from({length:d.days},(_,i)=>'<button '+act("day",String(i))+' aria-pressed="'+(U.day===i)+'" class="'+(U.day===i?"sel":"")+'"><b>Day '+(i+1)+'</b><span>'+dateText(d.start,i)+'</span></button>').join("")+'</div>';}
const section=(icon,title,action="")=>'<div class="sectionhead"><h2>'+ico(icon,21)+title+'</h2>'+action+'</div>';
function timeline(full=false) {
  const list=schedule(S.doc,U.day), adjusting=full&&edit()&&U.adjust;
  const actions=edit()?btn("新增景點","plus","new-stop","","btn addspot"):"";
  let html='<section class="card timeline">'+section("route","每日行程",actions)+dayTabs();
  if(adjusting)html+='<p class="sort-help">'+ico("grip",17)+'拖曳把手或使用上下按鈕，調整當天的景點順序。</p>';
  html+='<div class="timeline-body">';
  if(!list.length)html+=empty("route","這天還沒有安排景點",edit()?btn("加入第一個景點","plus","new-stop","","btn"):"");
  list.forEach((p,i)=>{
    if(i) {
      const km=distanceKm(p.prior,p), road=roadFor(p.prior,p);
      const dist=full&&km!==null?" · "+(road?"":"約 ")+km.toFixed(1)+" 公里":"";
      const timing=p.leg===null?"待補路程時間":(p.travel==null?"約 ":"")+duration(p.leg);
      html+='<div class="leg"><span></span><button '+act("leg",p.id)+'>'+ico(modes[p.mode].icon,15)+modes[p.mode].name+dist+' · '+timing+
        (edit()?ico("chev",13):"")+'</button>'+link(navUrl(p.prior,p),"導航","nav","navleg")+'</div>';
    }
    html+='<article class="stoprow" data-stop="'+esc(p.id)+'"><div class="timecol"><strong title="預計抵達時間">'+clock(p.arrive)+'</strong><small title="預計離開時間">'+clock(p.depart)+'</small></div>'+
      '<div class="rail"><i></i></div><button class="stopcard" '+act("spot",p.id)+'>'+photo(p)+'<div class="stopcopy"><span class="cat ctag'+
      (["自然景觀","人文景點","在地美食","戶外體驗"].indexOf(p.category)+1)+'">'+esc(p.category)+'</span><h3>'+esc(p.name)+'</h3><small>'+
      ico("clock",13)+'停留 '+duration(p.stay)+'</small>'+(full&&p.note?'<p>'+esc(p.note)+'</p>':'')+
      (p.delay?'<span class="fixed-time shifted">'+ico("clock",13)+'原訂 '+clock(p.arrival??540)+' · 已順延 '+duration(p.delay)+'</span>':
        full&&p.arrival!=null?'<span class="fixed-time">'+ico("clock",12)+'原訂抵達 '+clock(p.arrival)+'</span>':'')+
      '</div>'+ico("right",15)+'</button>';
    if(adjusting&&list.length>1) {
      html+='<div class="sort-tools"><button type="button" class="sort-handle" data-sort-handle aria-label="拖曳'+esc(p.name)+'">'+ico("grip",18)+'拖曳排序</button>'+
        '<div><button type="button" '+act("sort-up",p.id)+' aria-label="上移'+esc(p.name)+'" '+(i===0?'disabled':'')+'>'+ico("up",18)+'</button>'+
        '<button type="button" '+act("sort-down",p.id)+' aria-label="下移'+esc(p.name)+'" '+(i===list.length-1?'disabled':'')+'>'+ico("chev",18)+'</button></div></div>';
    }
    html+='</article>';
  });
  return html+'</div></section>';
}
function mapPanel(full=false){const locs=interact()?G.items:[];const action=full?'':ib("展開行程地圖","expand","view","map");const d=S.doc;const active=U.allMap?-1:U.day;const plotted=(active<0?d.stops:d.stops.filter(s=>s.day===active));const dayList=active<0?Array.from({length:d.days},(_,i)=>i):[active];const plans=dailySchedules(d,active<0?d.days-1:active);const legs=dayList.flatMap(day=>plans[day].slice(1));const real=legs.some(p=>roadFor(p.prior,p)),sketched=legs.some(p=>!roadFor(p.prior,p));const missing=plotted.filter(p=>!hasCoords(p)).length;return '<section class="card mapcard '+(full?'bigmap':'')+'">'+section("map","行程地圖",action)+'<div class="mapstage" data-map></div><div class="mapfoot"><div class="maplegend"><i class="dotstop"></i>行程景點'+(real?'<span class="dash solid"></span>道路路線':'')+(sketched?'<span class="dash"></span>景點連線':'')+'</div><button class="maprange" '+act("scope")+'>'+esc(U.allMap?"全旅程":"Day "+(U.day+1))+ico("chevs",13)+'</button></div>'+(missing?'<p class="mapnotice">'+missing+' 個景點待補座標</p>':'')+(full&&interact()?'<div class="mapactions">'+btn("旅伴定位","locate","gps","","btn")+'<span>'+locs.length+' 位旅伴正在分享位置</span></div>':'')+'</section>';}
function quickSaved(){const set=rankedFavorites(S.doc,S.votes).slice(0,2);return '<section class="card quicksaved">'+section("save","必推景點",'<button class="textbtn" '+act("view","saved")+'>查看全部</button>')+'<div class="qsgrid">'+(set.map(p=>'<button '+act("fdetail",p.id)+'>'+photo(p)+'<span><b>'+esc(p.name)+'</b><small>'+esc(p.area)+'</small></span></button>').join("")||empty("save","旅途靈感從這裡開始",btn("探索景點","compass","explore")))+'</div></section>';}
function heading(title,sub,action=""){return '<div class="pageheading"><div><h1>'+esc(title)+'</h1>'+(sub?'<p>'+esc(sub)+'</p>':'')+'</div>'+action+'</div>';}
function overview(){return hero()+stats()+'<div class="columns"><div>'+timeline()+'</div><div class="rightcol">'+mapPanel()+quickSaved()+'</div></div>';}
function itinerary(){const toggle=edit()?'<button type="button" class="btn '+(U.adjust?'primary':'')+'" '+act("adjust")+' aria-pressed="'+U.adjust+'">'+ico(U.adjust?"check":"sort",17)+(U.adjust?"完成調整":"調整行程")+'</button>':"";return heading("行程規劃",S.doc.name+' · '+S.doc.days+' 天行程',edit()?'<div class="itinerary-actions">'+historyButtons()+toggle+'</div>':'')+'<div class="columns"><div>'+timeline(true)+'</div><div>'+mapPanel()+'</div></div>';}
function mapPage(){const plans=dailySchedules(S.doc);return heading("路線地圖",S.doc.name+' · 點選標記可查看景點與導航')+dayTabs()+mapPanel(true)+'<section class="card routebelow">'+section("nav","分段導航")+(U.allMap?Array.from({length:S.doc.days},(_,i)=>i):[U.day]).map(day=>{const stops=plans[day];return '<h3 class="routeday">Day '+(day+1)+' · '+dateText(S.doc.start,day)+'</h3>'+(stops.length?stops.map(p=>'<div class="lineitem"><div><strong>'+esc(p.prior?p.prior.name+' → '+p.name:p.name)+'</strong><small>'+esc(p.prior?modes[p.mode].name+' · '+duration(p.leg):'當日起點')+'</small></div>'+link(navUrl(p.prior,p),"開啟導航")+'</div>').join(""):empty("route","此日尚未安排景點"));}).join("")+'</section>';}
function budget(){const d=S.doc,sp=totalSpent(d),bu=totalBudget(d),percent=bu?Math.round(sp/bu*100):0;
 const top=heading("旅費管理",d.name+' · 新台幣（TWD）',interact()?btn(edit()?"記錄花費":"登記我的墊款","plus","expense","","btn primary"):"");
 const summary='<section class="card budgetsummary"><div><small>旅程總預算</small><h2><span>NT$</span> '+money(bu)+'</h2>'+ (edit()?btn("設定預算","edit","budget-form","","textbtn"):"")+'</div><div class="budgetprogress"><div><strong>已花 NT$ '+money(sp)+'</strong><span>'+percent+'%</span></div><div class="bar"><i style="width:'+Math.min(100,percent)+'%"></i></div><small>'+(bu>=sp?"剩餘預算":"已超出預算")+' NT$ '+money(Math.abs(bu-sp))+'</small></div></section>';
 const tabs='<div class="tabs">'+[["expenses","花費明細"],["categories","分類預算"],["settle","團員分帳"]].map(([k,l])=>'<button class="'+(U.budgetTab===k?"sel":"")+'" '+act("budget-tab",k)+'>'+l+'</button>').join("")+'</div>';
 let body="";if(U.budgetTab==="expenses")body=d.expenses.length?[...d.expenses].reverse().map(e=>'<div class="lineitem expenseitem"><span class="itemicon">'+ico(categoryIcon(catNames[e.category]),19)+'</span><div><strong>'+esc(e.title)+'</strong><small>'+esc(e.date.slice(5).replace("-","/")+' · '+catNames[e.category]+' · '+who(e.payer).name+' 墊付'+(e.stop?' · '+(d.stops.find(p=>p.id===e.stop)?.name||''):''))+'</small></div><b class="amount">NT$ '+money(e.amount)+'</b>'+ (canManageExpense(S.role,S.member,e)?ib(edit()?"編輯花費":"編輯我的墊款","edit","expense",e.id):"")+'</div>').join(""):empty("receipt","還沒有記錄花費");
 if(U.budgetTab==="categories")body=categorySpending(d).map(({name,budget,used,percent})=>{
   const label=percent===null?"未編列預算":percent+"%";
   const details=(budget?"預算 NT$ "+money(budget):"未編列預算")+(used>budget&&budget?" · 超出 NT$ "+money(used-budget):"");
   const meter=percent===null?'aria-hidden="true"':'role="progressbar" aria-label="'+name+'預算使用率" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+Math.min(100,percent)+'" aria-valuetext="'+label+'"';
   return '<div class="lineitem category-budget"><span class="itemicon">'+ico(categoryIcon(name))+'</span><div><div class="category-heading"><strong>'+name+'</strong><b>已花 NT$ '+money(used)+'</b></div><div class="category-meter" '+meter+'><i style="width:'+Math.min(100,percent||0)+'%"></i></div><div class="category-caption"><span>'+details+'</span>'+(percent!==null?'<span>'+label+'</span>':'')+'</div></div></div>';
 }).join("");
 if(U.budgetTab==="settle"){const {balances,payments}=settle(d);body='<div class="settlegrid">'+balances.map(m=>'<div class="settlerow">'+avatar(m)+'<div><b>'+esc(m.name)+'</b><small>墊付 '+money(m.paid)+' · 應分攤 '+money(m.share)+'</small></div><strong class="'+(m.net<0?'owe':'get')+'">'+(m.net===0?'已平衡':(m.net<0?'應付 ':'應收 ')+'NT$ '+money(Math.abs(m.net)))+'</strong></div>').join("")+'</div><h3 class="subhead">建議轉帳方式</h3>'+(payments.length?payments.map(p=>'<div class="lineitem"><span class="itemicon">'+ico("coins")+'</span><div>'+esc(who(p.from).name)+' 支付給 <b>'+esc(who(p.to).name)+'</b></div><b class="amount">NT$ '+money(p.amount)+'</b></div>').join(""):'<p class="muted">目前所有旅伴的墊付款已平衡。</p>');}
 return top+summary+'<section class="card innercard">'+tabs+body+'</section>';}
function team(){const d=S.doc;return heading("旅伴與籌備",d.name+' · '+d.members.length+' 位旅伴','<div class="team-actions">'+(interact()?btn("旅伴互動","message","view","chat"):"")+(S.session?.isAdmin&&!d.members.some(m=>m.id===S.member)?btn("加入旅伴名單","members","admin-member"):"")+(edit()?btn("新增旅伴","plus","member","","btn primary"):"")+'</div>')+'<div class="columns teamcols"><section class="card innercard">'+section("members","旅伴名單",edit()?btn("管理權限","members","manage-roles","","btn small"):"")+'<div class="memberlist">'+d.members.map(m=>{const p=interact()&&G.items.find(r=>r.member===m.id),paid=d.expenses.filter(e=>e.payer===m.id).reduce((s,e)=>s+e.amount,0);return '<div class="lineitem">'+avatar(m)+'<div><strong>'+esc(m.name)+(S.member===m.id?' <small class="me">我</small>':'')+'</strong><small>已墊付 NT$ '+money(paid)+'</small></div><span class="memberstatus">'+(!interact()?'':p?'定位 '+new Date(p.observed).toLocaleTimeString("zh-TW",{hour:"2-digit",minute:"2-digit"}):'未分享位置')+'</span>'+(p?ib("查看旅伴位置","locate","member-map",m.id):"")+(edit()?ib("編輯旅伴","edit","member",m.id):"")+'</div>';}).join("")+'</div>'+(interact()?'<div class="locationbox">'+ico("locate",22)+'<div><b>我的位置分享</b><small>'+esc(G.error||(G.watch!==null?(G.last?'已開啟網頁定位':'正在取得位置'):(G.native?'已連接背景定位':'尚未開啟')) )+'</small></div>'+btn("設定","","gps","","btn")+'</div>':'')+'</section><section class="card innercard">'+section("task","籌備清單",edit()?ib("新增籌備項目","plus","task"):"")+'<select aria-label="篩選籌備負責人" id="team-filter">'+opts([["all","全部旅伴"],...d.members.map(m=>[m.id,m.name])],U.teamFilter)+'</select>'+ (d.tasks.filter(t=>U.teamFilter==="all"||t.member===U.teamFilter).map(t=>'<div class="lineitem task"><button class="checkbox '+(t.done?'checked':'')+'" aria-label="'+(t.done?'標為未完成':'標為完成')+'" '+act("toggle-task",t.id)+' '+(!canCheckTask(S.role,S.member,t)?'disabled':'')+'>'+(t.done?ico("check",14):"")+'</button><div><strong class="'+(t.done?'strike':'')+'">'+esc(t.title)+'</strong><small>'+esc(who(t.member).name)+'</small></div>'+(edit()?ib("修改項目","edit","task",t.id):"")+'</div>').join("")||empty("task","目前沒有籌備項目"))+'</section></div>';}
function favCards(){
 const d=S.doc,q=U.query.trim().toLowerCase();
 return rankedFavorites(d,S.votes).filter(p=>(p.name+p.area+p.category).toLowerCase().includes(q)).map(p=>{
   const heart=edit()?'<button class="favheart filled" '+act("unfavorite",p.id)+' title="移除推薦" aria-label="移除推薦">'+ico("heart",18)+'</button>':"";
   const by=d.members.find(m=>m.id===p.recommendedBy);
   const plan=isScheduled(d,p)?'<span class="scheduled-status">'+ico("check",15)+'已加入行程</span>':edit()?btn("加入行程","plus","fav-add",p.id,"btn small"):"";
   const vote=S.votes?.[p.id],count=S.votes===null?"…":vote?.count||0;
   const voting='<div class="place-voting">'+(interact()?'<button type="button" class="vote-button" '+act("vote",p.id)+' aria-label="'+esc((vote?.mine?"撤回":"投給")+p.name+"的一票")+'" aria-pressed="'+!!vote?.mine+'" '+(votePending(p.id)||S.votes===null?"disabled":"")+'>'+ (vote?.mine?ico("check",14)+" 已 +1":"+1")+'</button>':'')+'<span class="vote-count">'+count+' 票</span></div>';
   return '<article class="placecard"><button class="placepic" '+act("fdetail",p.id)+'>'+photo(p)+'</button>'+heart+
     '<div class="placebody"><span class="cat">'+esc(p.category)+'</span><h3>'+esc(p.name)+'</h3><p>'+ico("pin",14)+esc(p.area||"自訂景點")+'</p>'+
     (by?'<small class="recommended-by">'+esc(by.name)+' 推薦</small>':'')+'<div class="place-actions">'+voting+plan+'</div></div></article>';
 }).join("")||empty("save",q?"找不到符合的景點":"還沒有推薦的景點",btn("探索景點","compass","explore"));
}
function saved(){
 const exploring=U.favTab==="explore";
 const tabs='<div class="tabs">'+[["saved","推薦清單 "+S.doc.favorites.length],["explore","探索景點"]].map(([k,l])=>'<button class="'+(U.favTab===k?'sel':'')+'" '+act("fav-tab",k)+' aria-pressed="'+(U.favTab===k)+'">'+l+'</button>').join("")+'</div>';
 if(exploring){
   syncDirectory(queueRender);
   return '<div class="discovery-page">'+heading("探索景點","跨旅程精選庫，由旅伴投稿、系統管理員審核上架。",discoveryActions())+
     '<div class="filterbar">'+tabs+'</div>'+discoveryFilters()+'<div id="discovery-results">'+discoveryResults()+'</div></div>';
 }
 return heading("必推景點","旅伴們想推薦給這趟旅程的地方。",interact()?btn("新增推薦景點","plus","new-favorite","","btn primary"):"")+
   '<div class="filterbar">'+tabs+'<label class="search">'+ico("search",17)+'<input id="fav-search" value="'+esc(U.query)+'" placeholder="搜尋景點、地區" aria-label="搜尋景點或地區"></label></div><div id="favcards" class="placegrid">'+favCards()+'</div>';
}
function lobby(){
 if(!initializing && S.session?.needsSetup && S.sync!=="離線"){
   return '<main class="trip-lobby"><div class="brand"><img src="/favicon.svg?v=freeway" alt=""><div><strong>自遊行</strong><span>FREEWAY</span></div></div><section class="lobby-panel"><div class="lobby-photo"></div><div class="lobby-body"><h1>建立本站站主</h1><p>依本站帳號頁面的指引完成站主授權，就能建立第一趟旅程。</p><div class="lobby-actions"><a class="btn primary" href="/account">設定本站</a></div></div></section></main>';
 }
 const admin=S.session?.isAdmin,canCreate=S.session?.canCreate;
 const offline=S.sync==="離線";
 const title=initializing?"正在開啟自遊行…":offline?"目前離線":S.trips.length?"選擇旅程":admin?"目前沒有旅程":"尚未加入旅程";
 const description=initializing?"":offline?"連上網路後，即可確認身分並讀取已加入的旅程。":S.trips.length?"開啟旅程清單，選擇要查看的行程。":canCreate?"建立一趟新旅程，開始安排景點與邀請旅伴。":"開啟旅伴提供的邀請連結，或貼上連結加入旅程。";
 const actions=initializing?"":((S.trips.length||pendingLocalTrips().length)?btn(admin?"旅程管理":"我的旅程","bag","rooms"):"")+
   (admin?btn("精選庫審核","task","curated-queue"):"")+(canCreate?btn("新增旅程","plus","new-trip","","btn primary"):"")+btn("加入旅程","link","join-link","","btn "+(canCreate?"":"primary"))+installEntry("btn");
 return '<main class="trip-lobby"><div class="brand"><img src="/favicon.svg?v=freeway" alt=""><div><strong>自遊行</strong><span>FREEWAY</span></div></div><section class="lobby-panel"><div class="lobby-photo"></div><div class="lobby-body">'+(admin?'<small class="admin-label">系統管理員</small>':'')+'<h1>'+esc(title)+'</h1>'+(description?'<p>'+esc(description)+'</p>':'')+'<div class="lobby-actions">'+actions+'</div>'+(!initializing?'<div class="lobby-signin">'+signInLink("/",S.session?.signedIn)+'</div>':'')+'</div></section></main>';
}
function render(){
 if(!app)return;const d=S.doc;
 if(!d){
   if(lastRoom){lastRoom="";lastIdentity="";U.adjust=false;U.view="overview";closeDialog();switchGeo();}
   if(chatKey){leaveConversation();chatKey="";}if(U.map){U.map.destroy();U.map=null;}
   app.innerHTML=lobby();return;
 }
 const identity=[S.id,S.role,S.member].join("/");
 if(lastRoom&&lastRoom!==S.id){closeDialog();switchGeo();}
 if(lastRoom&&lastRoom===S.id&&lastIdentity!==identity){closeDialog();if(!interact())switchGeo();}
 lastIdentity=identity;
 if(lastRoom!==S.id){lastRoom=S.id;U.day=0;U.adjust=false;U.allMap=U.view==="map";U.teamFilter="all";}U.day=Math.min(U.day,d.days-1);
 if(!edit())U.adjust=false;
 if(gestures?.busy()){if(U.adjust&&U.view==="itinerary")return;gestures.cancel();}
 if((U.view==="chat"&&!interact())||(U.view==="itinerary"&&!edit()))U.view="overview";
 const currentChat=U.view==="chat"?JSON.stringify([S.id,S.role,S.member,S.session?.voiceEnabled,S.session?.isAdmin,U.menu,S.doc.name,S.doc.members.map(m=>[m.id,m.name]),S.doc.favorites.length]):"";
 if(currentChat&&currentChat===chatKey){
   const badge=app.querySelector(".sync");
   const label=S.storageFailed?"裝置空間不足":S.sync;
   if(badge&&badge.title!==label){badge.title=label;badge.querySelector("span").textContent=label;badge.classList.toggle("warn",S.sync.includes("離線")||!!S.conflict);}
   return;
 }
 if(chatKey)leaveConversation();chatKey=currentChat;
 const old=U.map,oldKey=U.mapKey,oldview=old?{view:{...old.view},layer:old.layer,selected:old.selected}:null;if(old)old.destroy();U.map=null;
 const page={overview,itinerary,map:mapPage,budget,team,chat:conversationPage,saved}[U.view]||overview;const focus=document.activeElement?.id,selection=["fav-search","catalog-search"].includes(focus)?document.activeElement.selectionStart:null;
 app.innerHTML=sidebar()+'<div class="workspace">'+header()+'<main class="content">'+page()+'</main></div><nav class="bottomnav" aria-label="行動裝置導覽">'+["overview",edit()?"itinerary":interact()?"chat":"map","budget","saved"].map(v=>'<button '+act("view",v)+' class="'+(v===U.view?'active':'')+'">'+ico(views[v][1],20)+'<small>'+({overview:"總覽",itinerary:"行程",map:"地圖",chat:"互動",budget:"旅費",saved:"必推景點"}[v])+'</small></button>').join("")+'<button '+act("menu")+'>'+ico("menu",20)+'<small>更多</small></button></nav>';
 if(currentChat)mountConversation(app.querySelector(".conversation-board"));
 const el=app.querySelector("[data-map]");if(el){const day=U.allMap?-1:U.day;const locs=interact()?G.items:[];U.mapKey=S.id+":"+U.view+":"+day+":"+d.stops.filter(s=>day<0||s.day===day).map(p=>[p.id,p.lat,p.lng]).join("|");U.map=new TripMap(el,{doc:d,day,locs});if(oldKey===U.mapKey&&oldview){Object.assign(U.map,oldview);U.map.draw();}}
 if(["fav-search","catalog-search"].includes(focus)){const input=document.getElementById(focus);if(input){input.focus();input.setSelectionRange(selection,selection);}}
}
function queueRender(){cancelAnimationFrame(renderFrame);renderFrame=requestAnimationFrame(render);}
export function go(v){if(!views[v]||(v==="chat"&&!interact())||(v==="itinerary"&&!edit()))return;gestures?.cancel();if(v!==U.view)U.adjust=false;U.view=v;U.menu=false;U.allMap=v==="map";window.scrollTo({top:0,behavior:"instant"});render();if(v==="saved"||v==="team")poll();}
export async function switchRoom(id){await switchGeo();closeDialog();await openRoom(id);await refreshList();go("overview");await locations();}
export const context={U,toast,go,switchRoom,render:queueRender};
app.addEventListener("click",async e=>{const el=e.target.closest("[data-action]");if(!el)return;const a=el.dataset.action,id=el.dataset.id||"";try{
 if(a==="view"){go(id);return;}if(a==="show-days"){app.querySelector(".timeline")?.scrollIntoView({block:"start",behavior:"smooth"});return;}if(a==="member-map"){const p=G.items.find(v=>v.member===id);if(p){go("map");if(U.map){U.map.view={lat:p.lat,lng:p.lng,z:14};U.map.selected="gps:"+id;U.map.draw();}}return;}if(a==="menu"){U.menu=!U.menu;render();return;}if(a==="day"){gestures.cancel();U.day=Number(id);U.allMap=false;render();return;}if(a==="scope"){U.allMap=!U.allMap;render();return;}
 if(a==="budget-tab"){U.budgetTab=id;render();return;}if(a==="fav-tab"||a==="explore"){U.favTab=a==="explore"?"explore":id;if(U.view!=="saved"||U.menu)go("saved");else render();return;}
 if(a==="vote"){await voteFor(id);return;}
 if(a==="undo"||a==="redo"){if(edit())await runHistory(a);return;}
 if(a==="adjust"){if(edit()&&U.view==="itinerary"){gestures.cancel();U.adjust=!U.adjust;render();}return;}
 if(a==="sort-up"||a==="sort-down"){const ids=schedule(S.doc,U.day).map(p=>p.id);await moveStop(id,ids.indexOf(id)+(a==="sort-up"?-1:1),ids);return;}
 if(a==="refresh-board"){await refreshFeed();return;}if(a==="board-page"){await changeFeedPage(el.dataset.section,Number(el.dataset.page));return;}
 if(["post-pin","post-unpin","post-up","post-down"].includes(a)){el.disabled=true;try{await pinPost(id,a.slice(5));}finally{el.disabled=false;}return;}if(a==="play-voice"){await playVoice(el,id);return;}
 if(a==="toggle-task"){if(!canCheckTask(S.role,S.member,S.doc.tasks.find(t=>t.id===id)))return;await change(d=>{const p=d.tasks.find(t=>t.id===id);p.done=!p.done;});return;}
 if(a==="curated-refresh"){await loadDirectory(true);render();return;}
 if(a==="curated-clear"){clearFilters();render();return;}
 if(a==="curated-recommend"){el.disabled=true;try{const added=await recommendPlace(id);toast(added?"已加入這趟旅程的必推景點":"這趟旅程已推薦過這個景點");}finally{if(el.isConnected)el.disabled=false;}return;}
 if(a==="unfavorite"){dialog("remove-favorite",id,context);return;}dialog(a,id,context);
 }catch(err){toast(err.message);}});
app.addEventListener("input",e=>{if(e.target.id==="catalog-search"){filterDirectory(e.target);return;}if(e.target.id==="fav-search"){U.query=e.target.value;document.getElementById("favcards").innerHTML=favCards();}});
app.addEventListener("change",e=>{if(e.target.tagName==="SELECT"&&filterDirectory(e.target))return;if(e.target.id==="team-filter"){U.teamFilter=e.target.value;render();}});
document.addEventListener("keydown",e=>{
 if(e.key==="Escape"&&U.menu){U.menu=false;render();return;}
 if(!edit()||U.view!=="itinerary"||U.menu||e.defaultPrevented||e.isComposing||e.altKey||!(e.ctrlKey||e.metaKey)||
    gestures?.busy()||document.querySelector("#overlay [role=dialog]")||
    e.target?.closest?.("input,textarea,select,[contenteditable]:not([contenteditable=false])"))return;
 const key=e.key.toLowerCase();
 const direction=key==="z"?(e.shiftKey?"redo":"undo"):key==="y"&&!e.shiftKey?"redo":null;
 if(!direction||!historyStatus()[direction])return;
 e.preventDefault();
 if(!e.repeat)runHistory(direction).catch(err=>toast(err.message));
});
app.addEventListener("error",e=>{if(e.target.tagName==="IMG"&&e.target.classList.contains("spotphoto")){const fallback=document.createElement("div");fallback.className="spotphoto no-photo";fallback.innerHTML=ico("mountain",25);e.target.replaceWith(fallback);}},true);
async function moveStop(id,index,expected) {
  if(!U.adjust||!edit()||U.view!=="itinerary")return;
  const current=schedule(S.doc,U.day);
  if(current.length!==expected.length || current.some((s,i)=>s.id!==expected[i])){toast("行程已由旅伴更新，請重新選擇位置");queueRender();return;}
  const day=U.day,trip=S.id;
  await change(d=>reorderDay(d,day,id,index));
  if(S.id===trip&&U.day===day){
    toast("已依新順序重算抵達與離開時間");
  }
}
gestures=wireReordering(app,{enabled:()=>U.view==="itinerary"&&U.adjust&&edit(),commit:(...args)=>moveStop(...args).catch(e=>toast(e.message)),settled:queueRender});
observe(queueRender,toast);wireGeo(queueRender,toast);
const inviteToken=()=>new URLSearchParams(location.hash.slice(1)).get("invite");
const invitation=inviteToken();
window.addEventListener("hashchange",()=>{const token=inviteToken();if(token)dialog("join",token,context);});
render();init(!!invitation).then(async()=>{initializing=false;queueRender();if(invitation)dialog("join",invitation,context);else await locations();}).catch(e=>toast(e.message));
setInterval(()=>{poll();locations();if(!document.hidden){refreshFeed();if(U.view==="saved"&&U.favTab==="explore")syncDirectory(queueRender);}},15000);
window.addEventListener("online",()=>{if(!S.id && S.sync==="離線")init(!!inviteToken());else poll();locations();});
document.addEventListener("visibilitychange",()=>{if(!document.hidden){poll();locations();}});
