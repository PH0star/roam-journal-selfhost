export const uid = () => crypto.randomUUID();
export const clone = x => JSON.parse(JSON.stringify(x));
export const catNames={transport:"整體交通",stay:"住宿",food:"餐飲",fare:"景點車資",ticket:"景點門票",shopping:"景點消費",other:"其他"};
export const modes={driving:{name:"開車",speed:36,factor:1.4,extra:4,icon:"car"},walking:{name:"步行",speed:4.3,factor:1.24,extra:0,icon:"walk"},bicycling:{name:"自行車",speed:15,factor:1.32,extra:1,icon:"bike"},transit:{name:"大眾運輸",speed:27,factor:1.46,extra:12,icon:"bus"}};
export const categories=["自然景觀","人文景點","在地美食","戶外體驗","其他"];
export const catalog=[
 ["qixingtan","七星潭","花蓮・新城","自然景觀",24.0278,121.6313,"沿著礫石海岸散步，聽海浪拍岸。",90],
 ["pine","松園別館","花蓮・花蓮市","人文景點",23.98324,121.61503,"在老松樹下欣賞歷史建築，遠眺花蓮港。",75],
 ["nightmarket","東大門夜市","花蓮・花蓮市","在地美食",23.9736,121.6126,"在夜市裡慢慢走，找一份最喜歡的花蓮小吃。",90],
 ["qingshui","清水斷崖","花蓮・秀林","自然景觀",24.2188,121.6898,"走訪海岸觀景點，收藏山壁與太平洋交會的景色。",60],
 ["liyu","鯉魚潭","花蓮・壽豐","自然景觀",23.9321,121.5094,"在潭畔散步，欣賞水面倒映的山巒。",75],
 ["ranch","瑞穗牧場","花蓮・瑞穗","戶外體驗",23.4799,121.3450,"造訪縱谷牧場，嚐一杯在地鮮乳。",60],
 ["brown","伯朗大道","臺東・池上","戶外體驗",23.0997,121.2131,"騎上單車，穿過池上的田野與山景。",90],
 ["sanxiantai","三仙台","臺東・成功","自然景觀",23.1240,121.4093,"從岸邊欣賞八拱橋與太平洋的海色。",75],
 ["tiehua","鐵花步道","臺東・臺東市","人文景點",22.7522,121.1458,"沿著舊鐵道路廊散步，探訪周邊文創小店。",60]
].map(([key,name,area,category,lat,lng,note,stay])=>({key,name,area,category,lat,lng,note,stay,photo:'/assets/'+key+'.webp',link:''}));
export const blankPlace=()=>({name:"",area:"",category:"自然景觀",note:"",lat:null,lng:null,link:"",photo:"",stay:60});
export const today=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);};
export function dateFor(start,i){const d=new Date(start+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+i);return d;}
export function dateText(start,i=0,format="short"){const d=dateFor(start,i);const m=d.getUTCMonth()+1,day=d.getUTCDate(),w="日一二三四五六"[d.getUTCDay()];if(format==="short")return m+"/"+day;if(format==="weekday")return "週"+w;if(format==="full")return (i===0?d.getUTCFullYear()+".":"")+String(m).padStart(2,"0")+"."+String(day).padStart(2,"0");return d.toISOString().slice(0,10);}
export function newDoc(name="我的新旅程",start=today(),days=3,region="",me="我"){
 const mid=uid();return {name,start,days,region,cover:"",budget:Object.fromEntries(Object.keys(catNames).map(k=>[k,0])),members:[{id:mid,name:me,color:0}],stops:[],expenses:[],tasks:[],favorites:[]};
}
export function nextCopyName(name,trips){
 const base=name.replace(/（副本(?: \d+)?）$/u,"").trim()||name;
 const taken=new Set(trips.map(t=>t.name));
 for(let n=1;;n++){
   const suffix=n===1?"（副本）":"（副本 "+n+"）";
   const prefix=base.slice(0,80-suffix.length).replace(/[\uD800-\uDBFF]$/u,"").trimEnd();
   const result=prefix+suffix;
   if(!taken.has(result))return result;
 }
}
export const hasCoords=p=>p && Number.isFinite(p.lat)&&Number.isFinite(p.lng)&&Math.abs(p.lat)<=90&&Math.abs(p.lng)<=180;
export function km(a,b){const rad=Math.PI/180,A=Math.sin((b.lat-a.lat)*rad/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((b.lng-a.lng)*rad/2)**2;return 12742*Math.asin(Math.min(1,Math.sqrt(A)));}
export function roadKey(a,b,mode=b.mode){if(!hasCoords(a)||!hasCoords(b))return "";const pt=p=>p.lng.toFixed(5)+","+p.lat.toFixed(5);return mode+":"+pt(a)+";"+pt(b);}
export function roadFor(a,b){return b?.road&&b.road.key===roadKey(a,b)?b.road:null;}
export function estimate(a,b){if(Number.isFinite(b.travel))return b.travel;const road=roadFor(a,b);if(road)return road.minutes;if(!hasCoords(a)||!hasCoords(b))return null;const m=modes[b.mode]||modes.driving;return Math.max(1,Math.round(km(a,b)*m.factor/m.speed*60+m.extra));}
export function dailySchedules(doc, throughDay=doc.days-1) {
  const days=Array.from({length:throughDay+1},()=>[]);
  for(const stop of doc.stops)days[stop.day]?.push(stop);
  let availableAt=null,minimumAvailableAt=0;
  return days.map((stops,day)=>{
    const offset=day*1440;
    stops.sort((a,b)=>a.order-b.order||a.id.localeCompare(b.id));
    return stops.map((stop,i)=>{
      const prior=stops[i-1],leg=prior?estimate(prior,stop):0;
      const requested=prior?stop.arrival:(stop.arrival??540);
      const earliest=availableAt!==null&&leg!==null?Math.max(0,availableAt-offset+leg):null;
      // Even with missing travel data a stop cannot precede the time already spent upstream.
      const minimum=Math.max(0,minimumAvailableAt-offset+(leg??0));
      let arrive=earliest;
      if(requested!=null)arrive=earliest!==null?Math.max(requested,earliest):(requested>=minimum?requested:null);
      const delay=arrive!==null&&requested!=null?arrive-requested:0;
      const depart=arrive===null?null:arrive+stop.stay;
      availableAt=depart===null?null:offset+depart;
      minimumAvailableAt=offset+(arrive??minimum)+stop.stay;
      return {...stop,arrive,depart,leg,earliest,delay,prior};
    });
  });
}
export const schedule=(doc,day)=>dailySchedules(doc,day)[day]||[];
export const clock=v=>v==null?"待估":String(Math.floor(v/60)%24).padStart(2,"0")+":"+String(v%60).padStart(2,"0")+(v>=1440?"⁺"+Math.floor(v/1440):"");
export const duration=n=>n==null?"待估":(n>=60?Math.floor(n/60)+" 小時"+(n%60?" "+n%60+" 分":""):n+" 分鐘");
export const money=n=>new Intl.NumberFormat("zh-TW",{maximumFractionDigits:2}).format((n||0)/100);
const placeText = value => (value || "").normalize("NFKC").trim().replace(/\s+/g, "").toLowerCase();
export function samePlace(a, b) {
  if (!a || !b) return false;
  if ((a.favoriteId && a.favoriteId === b.id) || (b.favoriteId && b.favoriteId === a.id) ||
      (a.sourceStop && a.sourceStop === b.id) || (b.sourceStop && b.sourceStop === a.id)) return true;
  if (a.key && b.key) return a.key === b.key;
  if (a.link && a.link === b.link) return true;
  if (!placeText(a.name) || placeText(a.name) !== placeText(b.name)) return false;
  if (hasCoords(a) && hasCoords(b)) return km(a,b) <= 0.03;
  return placeText(a.area) === placeText(b.area);
}
export const isScheduled = (doc, place) => doc.stops.some(stop => samePlace(stop, place));
export function rankedFavorites(doc, votes) {
  return [...doc.favorites].sort((a,b) => (votes?.[b.id]?.count || 0) - (votes?.[a.id]?.count || 0));
}
export function categorySpending(doc) {
  const spent = Object.fromEntries(Object.keys(catNames).map(key => [key, 0]));
  for (const expense of doc.expenses) spent[expense.category] += expense.amount;
  return Object.entries(catNames).map(([key,name]) => {
    const budget = doc.budget[key], used = spent[key];
    return {key, name, budget, used, percent: budget ? Math.round(used / budget * 100) : null};
  });
}
export const totalBudget=d=>Object.values(d.budget).reduce((a,b)=>a+b,0);
export const totalSpent=d=>d.expenses.reduce((a,b)=>a+b.amount,0);
export function settle(doc){
 const rows=Object.fromEntries(doc.members.map(p=>[p.id,{...p,paid:0,share:0,net:0}]));
 for(const e of doc.expenses){rows[e.payer].paid+=e.amount;const ids=[...e.who].sort();let rest=e.amount%ids.length;for(const id of ids)rows[id].share+=Math.floor(e.amount/ids.length)+(rest-->0?1:0);}
 const balances=Object.values(rows).map(r=>({...r,net:r.paid-r.share}));const credit=balances.filter(r=>r.net>0).map(r=>({...r,rem:r.net})),debt=balances.filter(r=>r.net<0).map(r=>({...r,rem:-r.net}));const payments=[];
 let i=0,j=0;while(i<debt.length&&j<credit.length){const amount=Math.min(debt[i].rem,credit[j].rem);payments.push({from:debt[i].id,to:credit[j].id,amount});debt[i].rem-=amount;credit[j].rem-=amount;if(!debt[i].rem)i++;if(!credit[j].rem)j++;}return {balances,payments};
}
export function navUrl(p,q){const dest=o=>hasCoords(o)?o.lat+","+o.lng:[o.name,o.area].filter(Boolean).join(" ");const u=new URL("https://www.google.com/maps/dir/");u.searchParams.set("api","1");if(p)u.searchParams.set("origin",dest(p));u.searchParams.set("destination",dest(q));u.searchParams.set("travelmode",q.mode||"driving");u.searchParams.set("dir_action","navigate");return u.href;}
export function mapUrl(p){if(p.link&&/^https?:\/\//i.test(p.link))return p.link;return "https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(hasCoords(p)?p.lat+","+p.lng:p.name+" "+(p.area||""));}
export function coordsFrom(s){if(!s)return null;let decoded=s;try{decoded=decodeURIComponent(s);}catch{}const matches=decoded.match(/!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/)||decoded.match(/(?:@|[?&](?:query|q|ll|destination)=|^\s*)(-?\d{1,2}(?:\.\d+)?)\s*[,，]\s*(-?\d{1,3}(?:\.\d+)?)/);if(!matches)return null;const p={lat:Number(matches[1]),lng:Number(matches[2])};return hasCoords(p)?p:null;}
export const listKeys=["members","stops","expenses","tasks","favorites"];
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function patches(old,next){
 const out=[];for(const k of ["name","region","start","days","cover"])if(!same(old[k],next[k]))out.push({k,field:k,from:old[k],to:next[k]});
 for(const k in next.budget)if(!same(old.budget[k],next.budget[k]))out.push({k:"budget",field:k,from:old.budget[k],to:next.budget[k]});
 for(const k of listKeys){const before=new Map(old[k].map(x=>[x.id,x])),after=new Map(next[k].map(x=>[x.id,x]));
 for(const [i,row] of old[k].entries())if(!after.has(row.id))out.push({k,id:row.id,from:row,to:null,nextId:old[k][i+1]?.id??null,prevId:old[k][i-1]?.id??null});
 for(const [i,row] of next[k].entries()){const id=row.id,b=before.get(id);if(!b){out.push({k,id,from:null,to:row,nextId:next[k][i+1]?.id??null,prevId:next[k][i-1]?.id??null});continue;}for(const field of Object.keys(row))if(!same(b[field],row[field]))out.push({k,id,field,from:b[field]??null,to:row[field]});}}
 return out;
}
export function merge(doc,ops,strict=false){
 const d=clone(doc);const denied=["__proto__","constructor","prototype"];for(const o of ops){if(!o||typeof o!=="object"||denied.includes(o.field)||denied.includes(o.k)||o.field==="id")throw Error("無效的更新欄位");
 let object,key;if(listKeys.includes(o.k)){const list=d[o.k],i=list.findIndex(p=>p.id===o.id);
 if(!o.field){const now=i<0?null:list[i];if(!strict&&same(now,o.to))continue;if(!same(now,o.from))throw Error("這筆資料剛被另一位旅伴修改");if(o.to===null)list.splice(i,1);else if(i<0&&o.to.id===o.id){
   const next=o.nextId==null?-1:list.findIndex(r=>r.id===o.nextId);
   const prev=next<0&&o.prevId!=null?list.findIndex(r=>r.id===o.prevId):-1;
   list.splice(next>=0?next:prev>=0?prev+1:list.length,0,o.to);
 }else throw Error("無效項目");continue;}
 if(i<0)throw Error("這筆資料已被移除");object=list[i];key=o.field;if(!Object.hasOwn(object,key)&&!["key","road","favoriteId","sourceStop"].includes(key))throw Error("無效欄位");
 }else if(o.k==="budget"&&Object.hasOwn(catNames,o.field)){object=d.budget;key=o.field;}else if(["name","region","start","days","cover"].includes(o.k)&&o.k===o.field){object=d;key=o.k;}else throw Error("無效的旅程更新");
 if(!strict&&same(object[key]??null,o.to))continue;if(!same(object[key]??null,o.from))throw Error("同一欄位剛被另一位旅伴修改");object[key]=o.to;}return d;
}
const txt=(x,min,max)=>typeof x==="string"&&x.length>=min&&x.length<=max;
const num=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
export const safeImg=s=>typeof s==="string"&&(/^\/assets\/[a-z0-9_-]+\.webp$/.test(s)||/^https:\/\//i.test(s)||/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(s));
export function checkDoc(d){
 const fail=t=>{throw Error(t);};const date=x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x+"T12:00:00Z").toISOString().slice(0,10)===x;
 if(!d||!txt(d.name?.trim(),1,80)||!txt(d.region,0,100)||!num(d.days,1,60)||!date(d.start)||!txt(d.cover,0,250000)||(d.cover&&!safeImg(d.cover)))fail("請檢查旅程名稱、日期與天數（1–60 天）");
 for(const k of listKeys){if(!Array.isArray(d[k])||d[k].length>1000||d[k].some(r=>!r||!txt(r.id,1,100))||new Set(d[k].map(x=>x.id)).size!==d[k].length)fail("旅程項目格式有誤");}
 const mem=new Set(d.members.map(p=>p.id)),spots=new Set(d.stops.map(p=>p.id));if(!mem.size||mem.size>80||d.members.some(p=>!txt(p.name?.trim(),1,40)||!num(p.color,0,15)))fail("請保留至少一位旅伴，填寫旅伴姓名");
 for(const k of Object.keys(catNames))if(!num(d.budget?.[k],0,99999999999))fail("預算金額無效");
 for(const p of [...d.stops,...d.favorites]){if((p.favoriteId!=null&&!txt(p.favoriteId,1,100))||(p.sourceStop!=null&&!txt(p.sourceStop,1,100))||!txt(p.name?.trim(),1,100)||!txt(p.note,0,2000)||!txt(p.area,0,140)||!categories.includes(p.category)||!num(p.stay,0,1440)||!txt(p.link,0,2000)||(p.link&&!/^https?:\/\//i.test(p.link))||!txt(p.photo,0,250000)||(p.photo&&!safeImg(p.photo))||(!(p.lat===null&&p.lng===null)&&!hasCoords(p)))fail("請檢查景點名稱、縮圖、連結及經緯度");}
 for(const p of d.stops)if(!num(p.day,0,d.days-1)||!Number.isFinite(p.order)||!Object.hasOwn(modes,p.mode)||(p.travel!==null&&!num(p.travel,0,10080))||(p.arrival!==null&&!num(p.arrival,0,10079)))fail("有景點超出旅程天數或時間範圍");
 for(const p of d.stops){const r=p.road;if(r!=null&&(!txt(r.key,3,150)||!num(r.minutes,1,10080)||!num(r.meters,0,30000000)||!Array.isArray(r.coords)||r.coords.length<2||r.coords.length>350||r.coords.some(c=>!Array.isArray(c)||c.length!==2||!hasCoords({lng:c[0],lat:c[1]}))))fail("道路路線資料無效");}
 for(const e of d.expenses)if(!txt(e.title?.trim(),1,120)||!num(e.amount,1,99999999999)||!Object.hasOwn(catNames,e.category)||!mem.has(e.payer)||!Array.isArray(e.who)||!e.who.length||new Set(e.who).size!==e.who.length||e.who.some(id=>!mem.has(id))||(e.stop&&!spots.has(e.stop))||!date(e.date))fail("請確認金額、墊付者及分攤對象");
 for(const t of d.tasks)if(!txt(t.title?.trim(),1,150)||!mem.has(t.member)||typeof t.done!=="boolean")fail("請填寫籌備項目與負責人");
 if(new TextEncoder().encode(JSON.stringify(d)).length>1450000)fail("旅程容量已滿，請改以圖片網址加入縮圖");return d;
}

export function distanceKm(from, to) {
  const road = roadFor(from, to);
  if (road) return road.meters / 1000;
  if (!hasCoords(from) || !hasCoords(to)) return null;
  return km(from, to) * modes[to.mode].factor;
}

// Reduce each stop to its inbound leg, without changing the stored stop order.
export function legOrigins(stops) {
  const previous = new Map(), last = new Map();
  for (const stop of [...stops].sort((a,b)=>a.day-b.day || a.order-b.order || a.id.localeCompare(b.id))) {
    previous.set(stop.id,last.get(stop.day));
    last.set(stop.day,stop.id);
  }
  return previous;
}
export function clearChangedLegs(stops, before, explicitTravelId=null) {
  const after=legOrigins(stops);
  for(const stop of stops) {
    if(!before.has(stop.id) || before.get(stop.id)===after.get(stop.id))continue;
    if(stop.id!==explicitTravelId)stop.travel=null;
    if(stop.road)stop.road=null;
  }
}

// A manual leg duration and a saved road belong to a particular pair of neighbours.
export function reorderDay(doc, day, movingId, targetIndex) {
  const stops = doc.stops.filter(p => p.day === day).sort((a,b) => a.order - b.order || a.id.localeCompare(b.id));
  const from = stops.findIndex(p => p.id === movingId);
  if (from < 0 || !Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= stops.length || from === targetIndex) return false;
  const previous = legOrigins(stops);
  const [moving] = stops.splice(from, 1);
  stops.splice(targetIndex, 0, moving);
  stops.forEach((stop,i) => {
    stop.order = (i + 1) * 100;
  });
  clearChangedLegs(stops,previous);
  return true;
}
