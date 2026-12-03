import {S,api} from "./store.js";
import {navUrl} from "./model.js";
import {canInteract,canManagePost,canPlan} from "./permissions.js";
import {esc,ico,link,btn} from "./ui.js";

let active=null;
const shortDate=new Intl.DateTimeFormat("zh-TW",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false});
export const postTypes={text:"文字留言",voice:"語音留言",meet:"會合約定"};

function section(key,title,icon,actions,note="") {
  return '<section class="card feed-card" aria-label="'+title+'" data-section="'+key+'">'+
    '<div class="board-head"><h2>'+ico(icon,21)+title+'</h2><div class="board-actions">'+actions+'</div></div>'+note+
    '<div class="feed-list"></div><p class="feed-empty" hidden></p><nav class="feed-pages" aria-label="'+title+'分頁" hidden></nav></section>';
}
export function conversationPage() {
  const voice=S.session?.voiceEnabled === true;
  const upgrade=S.session?.isAdmin ? ' <a class="textbtn" href="/account#upgrade-voice">升級語音傳送</a>' : "";
  const voiceNote=S.session?.voiceEnabled === false ? '<p class="formnote">本站尚未啟用語音留言。'+upgrade+'</p>' : "";
  return '<div class="pageheading"><div><h1>旅伴互動</h1><p>'+esc(S.doc.name)+'</p></div></div><div class="conversation-board">'+
    section("meetings","會合約定","calendarclock",btn("約定會合","plus","compose-meet","","btn primary"))+
    section("messages","旅伴留言","message",btn("文字留言","message","compose-text","","btn primary")+(voice?btn("錄製語音","mic","compose-voice"):""),voiceNote)+
    '<div class="feed-status" role="status">正在讀取旅伴互動…</div></div>';
}
export function leaveConversation() {
  if(!active)return;
  for(const item of active.audio.values())URL.revokeObjectURL(item.url);
  active=null;
}
export function mountConversation(el) {
  leaveConversation();
  active={el,id:S.id,entries:new Map(),audio:new Map(),pages:{meetings:0,messages:0},busy:false,again:false};
  refreshFeed();
}
export function currentPost(seq) {
  if(!active||active.id!==S.id)return null;
  return active.entries.get(Number(seq))||null;
}
function controls(row,index,totalPinned) {
  if(!canManagePost(S.role,S.member,row))return "";
  const seq=String(row.seq),type=postTypes[row.kind];
  let actions=row.kind==="voice"&&S.session?.voiceEnabled!==true?"":btn(row.kind==="voice"?"重新錄音":"修改","edit","edit-post",seq,"post-action");
  if(canPlan(S.role)) {
    actions+=btn(row.rank?"取消置頂":"置頂","pinboard",row.rank?"post-unpin":"post-pin",seq,"post-action");
    if(row.rank&&index>0)actions+=btn("上移置頂順序","up","post-up",seq,"post-action");
    if(row.rank&&index+1<totalPinned)actions+=btn("下移置頂順序","chev","post-down",seq,"post-action");
  }
  actions+=btn("刪除","trash","delete-post",seq,"post-action dangerlink");
  return '<details class="post-manage"><summary aria-label="管理'+type+'">'+ico("edit",14)+'管理</summary><div class="post-options">'+actions+'</div></details>';
}
function postNode(row,index,totalPinned) {
  const article=document.createElement("article"),detail=row.detail;
  const name=S.doc.members.find(m=>m.id===row.member)?.name||row.author;
  article.className="post post-"+row.kind;
  article.dataset.seq=String(row.seq);
  article.setAttribute("aria-label",name+"的"+postTypes[row.kind]);
  let body;
  if(row.kind==="meet") {
    const dest={name:detail.place,lat:detail.lat,lng:detail.lng};
    body='<div class="meeting-card"><div class="meeting-icon">'+ico("routepin",22)+'</div><div><strong>'+esc(detail.place)+'</strong>'+
      '<p><time datetime="'+esc(detail.when)+'">'+esc(detail.when.replace("T"," ").replaceAll("-","/"))+' · 當地時間</time></p>'+
      link(navUrl(null,dest),"開啟會合導航","nav","linkbtn")+'</div></div>';
  } else if(row.kind==="voice") {
    body=S.session?.voiceEnabled!==true?'<p class="formnote">本站目前無法播放這則語音。</p>':'<div class="voice-post">'+btn("播放語音 · "+Math.max(1,Math.ceil(detail.seconds))+" 秒","play","play-voice",String(row.seq),"btn play-voice")+'</div>';
  } else body='<p class="post-text">'+esc(detail.text)+'</p>';
  article.innerHTML='<header><div class="post-author"><b>'+esc(name)+'</b>'+(row.member===S.member?'<small class="me">我</small>':'')+
    (row.rank?'<small class="pin-label">'+ico("pinboard",13)+'置頂</small>':'')+'</div><div class="post-meta"><time datetime="'+new Date(row.created).toISOString()+'">'+esc(shortDate.format(row.created))+(row.version>1?' · 已修改':'')+
    '</time>'+controls(row,index,totalPinned)+'</div></header>'+body;
  return article;
}
function showPage(state,key,data) {
  const area=state.el.querySelector('[data-section="'+key+'"]'),list=area.querySelector(".feed-list"),old=new Map(Array.from(list.children,n=>[Number(n.dataset.seq),n]));
  for(const [index,row] of data.items.entries()) {
    state.entries.set(row.seq,row);
    const absolute=data.offset+index;
    const stamp=[row.version,row.rank,absolute>0,absolute+1<data.pinned].join("/");
    let node=old.get(row.seq);
    if(node?.dataset.stamp!==stamp) {
      const fresh=postNode(row,absolute,data.pinned),player=node?.querySelector("audio");
      if(player&&S.session?.voiceEnabled===true&&state.audio.get(row.seq)?.version===row.version)fresh.querySelector(".voice-post").replaceChildren(player);
      if(node)node.replaceWith(fresh);
      node=fresh;node.dataset.stamp=stamp;
    }
    if(list.children[index]!==node)list.insertBefore(node,list.children[index]||null);
    old.delete(row.seq);
  }
  for(const node of old.values())node.remove();
  const empty=area.querySelector(".feed-empty");
  empty.hidden=!!data.total;empty.textContent=key==="meetings"?"尚未約定會合時間與地點":"還沒有旅伴留言";
  const pager=area.querySelector(".feed-pages");
  pager.hidden=data.pages<=1;
  if(!pager.hidden) {
    const pagerButton=(label,p,disabled)=>'<button type="button" class="btn small" data-action="board-page" data-section="'+key+'" data-page="'+p+'" '+(disabled?'disabled':'')+'>'+label+'</button>';
    pager.innerHTML=pagerButton("上一頁",data.page-1,data.page===0)+'<span>第 '+(data.page+1)+' / '+data.pages+' 頁</span>'+pagerButton("下一頁",data.page+1,data.page+1===data.pages);
  }
}
export function changeFeedPage(key,page) {
  if(!active||!Object.hasOwn(active.pages,key)||!Number.isSafeInteger(page)||page<0)return;
  active.pages[key]=page;return refreshFeed();
}
export async function refreshFeed() {
  const state=active;
  if(!state||!state.el.isConnected||state.id!==S.id||!canInteract(S.role))return;
  if(state.busy){state.again=true;return;}
  const status=state.el.querySelector(".feed-status"),requested={...state.pages};
  state.busy=true;
  try {
    const result=await api("board",{id:state.id,meetingPage:requested.meetings,messagePage:requested.messages});
    if(active!==state||Object.keys(requested).some(k=>requested[k]!==state.pages[k]))return;
    state.entries.clear();
    for(const key of ["meetings","messages"]) {
      state.pages[key]=result[key].page;
      showPage(state,key,result[key]);
    }
    for(const [seq,item] of state.audio)if(state.entries.get(seq)?.version!==item.version){
      URL.revokeObjectURL(item.url);state.audio.delete(seq);
    }
    status.textContent="";
  } catch(e) {
    if(active===state){status.textContent=e.message+" ";status.insertAdjacentHTML("beforeend",btn("重新整理","","refresh-board","","textbtn"));}
  } finally {
    state.busy=false;
    if(active===state&&state.again){state.again=false;refreshFeed();}
  }
}
export async function pinPost(seq,move) {
  const state=active,row=currentPost(seq);
  if(!row||!canPlan(S.role))return;
  const key=row.kind==="meet"?"meetings":"messages";
  try {
    await api("pin-post",{id:state.id,seq:row.seq,rank:row.rank,move});
    if(active!==state)return;
    if(move==="pin")state.pages[key]=0;
    else if(move==="up"||move==="down"){
      const list=state.el.querySelector('[data-section="'+key+'"] .feed-list');
      const edge=move==="up"?list.firstElementChild:list.lastElementChild;
      if(Number(edge?.dataset.seq)===row.seq)state.pages[key]=Math.max(0,state.pages[key]+(move==="up"?-1:1));
    }
  } finally {if(active===state)await refreshFeed();}
}
export async function playVoice(button,seq) {
  const state=active,row=currentPost(seq);
  if(S.session?.voiceEnabled!==true||!state||!row||!canInteract(S.role)||button.disabled)return;
  button.disabled=true;
  try {
    const blob=await api("voice",{id:state.id,seq:row.seq,version:row.version},{audio:true,timeout:45000});
    if(S.session?.voiceEnabled!==true||active!==state||!button.isConnected||currentPost(seq)?.version!==row.version)return;
    const player=document.createElement("audio"),url=URL.createObjectURL(blob);
    state.audio.set(row.seq,{url,version:row.version});player.controls=true;player.src=url;player.setAttribute("aria-label","播放旅伴語音留言");
    button.replaceWith(player);
    try{await player.play();}catch{player.focus();}
  } finally {button.disabled=false;}
}
