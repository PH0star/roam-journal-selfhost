import {safeImg,hasCoords} from "./model.js";
export const esc=s=>String(s??"").replace(/[&<>"']/g,v=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[v]));
export const ico=(n,s=19)=>'<svg class="ic" width="'+s+'" height="'+s+'" aria-hidden="true"><use href="/icons.svg#'+n+'"></use></svg>';
export const act=(a,id="")=>'data-action="'+esc(a)+'" '+(id?'data-id="'+esc(id)+'"':"");
export const btn=(text,icon,action,id="",cls="btn")=>'<button type="button" class="'+cls+'" '+act(action,id)+'>'+ (icon?ico(icon,17):"")+'<span>'+esc(text)+'</span></button>';
export const ib=(label,icon,action,id="",cls="iconbtn")=>'<button type="button" class="'+cls+'" title="'+esc(label)+'" aria-label="'+esc(label)+'" '+act(action,id)+'>'+ico(icon,17)+'</button>';
export const opts=(list,selected)=>list.map(([v,label])=>'<option value="'+esc(v)+'" '+(String(v)===String(selected)?"selected":"")+'>'+esc(label)+'</option>').join("");
export function signInLink(returnTo="/",signedIn=false){
 const hash = returnTo.startsWith("/#invite=") ? returnTo.slice(1) : "";
 const label = signedIn ? "帳號與登出" : hash ? "使用本站帳號加入" : "本站帳號登入";
 return '<a class="btn signin-link" href="/account'+esc(hash)+'">'+label+'</a>';
}
export const photo=(p,cls="")=>p.photo&&safeImg(p.photo)?'<img class="spotphoto '+cls+'" src="'+esc(p.photo)+'" alt="'+esc(p.name)+'情境縮圖" loading="lazy" referrerpolicy="no-referrer">':'<div class="spotphoto no-photo '+cls+'">'+ico("mountain",27)+'</div>';
export const avatar=(m,size="")=>'<span class="avatar c'+(m.color%8)+' '+size+'" title="'+esc(m.name)+'">'+esc(Array.from(m.name).slice(-1).join(""))+'</span>';
export const empty=(icon,title,action="")=>'<div class="empty">'+ico(icon,30)+'<strong>'+esc(title)+'</strong>'+action+'</div>';
export const link=(href,label,icon="nav",cls="linkbtn")=>'<a class="'+cls+'" target="_blank" rel="noopener noreferrer" href="'+esc(href)+'">'+ico(icon,15)+esc(label)+'</a>';
export const categoryIcon=c=>({"交通":"car","整體交通":"car","住宿":"bed","餐飲":"utensils","景點車資":"bus","景點門票":"ticket","景點消費":"cart","其他":"receipt"}[c]||"receipt");
