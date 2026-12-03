import {tripAccess,permissions,listTrips,createTrip,copyTrip,setTripLock,deleteTrip,cleanDeletedAudio} from "./trip-management.js";
import {discoveryAction} from "./discovery-api.js";
import {readVotes,setVote,cleanRemoved} from "./votes.js";
import {guestKey,manageAccess} from "./member-access.js";
import {canPlan,canInteract,maySave,roleRank} from "../public/js/permissions.js";
import {conversationAction} from "./conversation-api.js";
import {checkDoc, merge, uid, roadKey, schedule, hasCoords} from "../public/js/model.js";

const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
const reject=(status,message)=>{throw Object.assign(new Error(message),{status});};
const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");
const secret=()=>uid().replaceAll("-","")+uid().replaceAll("-","");
const week=7*86400000;
function trackerPassword(request) {
 const header=request.headers.get("authorization")||"";
 const basic=/^Basic ([a-z0-9+/]+=*)$/i.exec(header);
 if(!basic)return "";
 try{return /^roam:([0-9a-f]{64})$/.exec(atob(basic[1]))?.[1]||"";}catch{return "";}
}
async function readBody(req){if(Number(req.headers.get("content-length")||0)>1700000)reject(413,"資料太大");const raw=await req.text();if(raw.length>1700000)reject(413,"資料太大");try{return raw?JSON.parse(raw):{};}catch{reject(400,"資料格式錯誤");}}
export async function handleJournal(req,db,bucket,accountActor=null){
 try{
  if(!db)reject(503,"旅程同步服務暫時無法連線");
  const url=new URL(req.url),path=url.pathname.split("/").filter(Boolean).slice(1),action=path[0],now=Date.now();
  const one=(sql,...args)=>db.prepare(sql).bind(...args).first(),run=(sql,...args)=>db.prepare(sql).bind(...args).run(),all=async(sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
  if(req.method!=="POST")reject(405,"請以 POST 傳送");
  async function position(token,body,native,tripId,actorId,headerAuth=false){
   if(!/^[a-f0-9]{64}$/.test(token||""))reject(403,"此定位連線已失效");
   const key=await digest(headerAuth?"native-basic:"+token:token),tr=await one(`SELECT t.* FROM trackers t JOIN ${tripAccess} m ON m.trip=t.trip AND m.actor=t.actor AND m.member=t.member WHERE t.token=? AND t.expires>? AND m.role IN ('owner','editor','participant')`,key,now);
   if(!tr||tr.kind!==(native?"native":"browser")||(!native&&(tr.trip!==tripId||tr.actor!==actorId)))reject(403,"此定位連線已失效，請重新開啟分享");
   if(native&&body?._type!=="location")return response([]);
   const lat=body.lat,lng=native?body.lon:body.lng;const time=Math.round(native?Number(body.tst)*1000:Number(body.timestamp)),acc=Number(native?body.acc:body.accuracy);
   if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180||!Number.isFinite(time)||time>now+120000)reject(400,"定位資料無效");
   if(time>=now-900000)await run("UPDATE trackers SET lat=?,lng=?,accuracy=?,observed=? WHERE token=? AND expires>? AND (observed IS NULL OR observed<=?)",lat,lng,Number.isFinite(acc)?Math.max(0,acc):null,Math.min(time,now),key,now,time);
   return response(native?[]:{ok:true});
  }
  if(url.pathname==="/api/tracker"){
   const password=trackerPassword(req);
   if(!password){const denied=response({error:"請使用 OwnTracks 的本站定位帳密"},401);denied.headers.set("WWW-Authenticate",'Basic realm="Roam tracker"');return denied;}
   return await position(password,await readBody(req),true,null,null,true);
 }
 if(action==="tracker"&&path.length===2)return await position(path[1],await readBody(req),true);
  if(req.headers.get("sec-fetch-site")==="cross-site")reject(403,"請從旅途手帳開啟");
  const device=req.headers.get("x-journal-device")||"";
  if(!/^[a-f0-9]{64}$/.test(device))reject(401,"此裝置尚未建立連線");const actor=accountActor || await digest("device:"+device),b=await readBody(req);
  if(b?.expectedScope!==undefined&&b.expectedScope!==await digest("cache:"+actor))reject(409,"登入身分已變更，請重新開啟帳號頁");
 const signedIn=Boolean(accountActor);
  const admin=await one("SELECT actor FROM system_admin WHERE slot=1");
  const identity={signedIn,isAdmin:signedIn && admin?.actor===actor,needsSetup:!admin,voiceEnabled:!!bucket};
  if(action?.startsWith("curated-"))return response(await discoveryAction(action,{db,actor,identity,b,reject}));
  if(action==="list"){
   const [trips,session]=await Promise.all([listTrips(db,actor),permissions(db,actor,identity,digest)]);
   await cleanDeletedAudio(db,bucket);return response({trips,session});
  }
  if(action==="create")return response(await createTrip(db,actor,b,reject));
  if(action==="copy-trip")return response(await copyTrip(db,actor,b,digest,reject));
  if(action==="trip-lock")return response(await setTripLock(db,actor,identity,b,reject));
  if(action==="delete-trip")return response(await deleteTrip(db,bucket,actor,b.id||"",reject));
  if(action==="join"||action==="invitation"){
   if(!/^[a-f0-9]{64}$/.test(b.token||""))reject(404,"邀請連結無效");const hash=await digest(b.token);
   const inv=await one("SELECT i.*,t.doc,t.rev FROM invites i JOIN trips t ON t.id=i.trip WHERE i.token=? AND i.expires>?",hash,now);
   if(!inv)reject(404,"邀請已到期或已被撤銷，請向旅程建立者索取新連結");
   let doc=JSON.parse(inv.doc);const target=doc.members.find(m=>m.id===inv.member);if(inv.member&&!target)reject(410,"這位旅伴已移出名單");
   const cap=inv.member?await one("SELECT role FROM member_access WHERE trip=? AND member=?",inv.trip,inv.member):null;
   const offered=cap&&roleRank[cap.role]<roleRank[inv.role]?cap.role:inv.role;
   if(action==="invitation")return response({name:doc.name,role:offered,member:target?.name||""});
   const prior=await one("SELECT * FROM membership WHERE trip=? AND actor=?",inv.trip,actor);
   const locked=prior?.member&&await one("SELECT 1 FROM member_access WHERE trip=? AND member=?",inv.trip,prior.member);
   if(prior&&(locked||roleRank[prior.role]>=roleRank[offered]))return response({id:inv.trip});
   let mid=inv.member||prior?.member||null;const needsName=offered!=="viewer"&&!mid;
   if(needsName){const name=typeof b.name==="string"?b.name.trim():"";if(!name||name.length>40)reject(400,"請輸入你的旅伴暱稱");mid=await guestKey(inv.trip,actor,digest);
    for(let i=0;i<5;i++){const row=await one("SELECT rev,doc FROM trips WHERE id=?",inv.trip);doc=JSON.parse(row.doc);if(doc.members.some(m=>m.id===mid))break;doc.members.push({id:mid,name,color:doc.members.length%8});checkDoc(doc);const u=await run("UPDATE trips SET doc=?,rev=rev+1 WHERE id=? AND rev=?",JSON.stringify(doc),inv.trip,row.rev);if(u.meta.changes)break;if(i===4)reject(409,"旅程正在更新，請再試一次");}
   }
   await run(`INSERT INTO membership(trip,actor,role,member,invitation)
     SELECT i.trip,?,CASE WHEN cap.role='viewer' OR i.role='viewer' THEN 'viewer'
       WHEN cap.role='participant' THEN 'participant' ELSE i.role END,?,i.token
     FROM invites i LEFT JOIN member_access cap ON cap.trip=i.trip AND cap.member=?
     WHERE i.token=? AND i.trip=? AND i.expires>?
       AND (? IS NULL OR EXISTS (SELECT 1 FROM trips t,json_each(t.doc,'$.members') m
         WHERE t.id=i.trip AND json_extract(m.value,'$.id')=?))
     ON CONFLICT(trip,actor) DO UPDATE SET role=excluded.role,member=excluded.member,invitation=excluded.invitation
     WHERE NOT EXISTS (SELECT 1 FROM member_access WHERE trip=membership.trip AND member=membership.member)
       AND ((membership.role='viewer' AND excluded.role IN ('participant','editor'))
         OR (membership.role='participant' AND excluded.role='editor'))`,actor,mid,mid,hash,inv.trip,Date.now(),mid,mid);
   if(!await one("SELECT 1 FROM membership WHERE trip=? AND actor=?",inv.trip,actor))reject(403,"邀請已失效，請索取新連結");
   if(prior?.member&&prior.member!==mid)await run("DELETE FROM trackers WHERE trip=? AND actor=? AND member!= (SELECT member FROM membership WHERE trip=? AND actor=?)",inv.trip,actor,inv.trip,actor);
   return response({id:inv.trip});
  }
  const id=b.id;const acc=await one(`SELECT a.role,a.member,t.locked FROM ${tripAccess} a JOIN trips t ON t.id=a.trip WHERE a.trip=? AND a.actor=?`,id||"",actor);
  if(!acc)reject(403,"你尚未加入這趟旅程，請使用旅伴提供的邀請連結");
  const snapshot=async()=>{const t=await one("SELECT doc,rev FROM trips WHERE id=?",id);return {doc:JSON.parse(t.doc),rev:t.rev,role:acc.role,member:acc.member};};
  if(action==="get"){
   const extra=b.withVotes===true?{session:await permissions(db,actor,identity,digest),locked:!!acc.locked,votes:await readVotes(db,id,acc.member),guestCode:!acc.member?(await guestKey(id,actor,digest)).slice(-6).toUpperCase():""}:{};
   if(b.since!=null){const s=await one("SELECT rev FROM trips WHERE id=?",id);if(s.rev===b.since)return response({unchanged:true,rev:s.rev,role:acc.role,member:acc.member,...extra});}
   return response({...await snapshot(),...extra});
  }
  const deny=()=>{throw Object.assign(new Error("你的旅程角色沒有這項操作權限"),{status:403,code:"operation_denied"});};
  if(action==="access-list"||action==="set-role")return response(await manageAccess(action,{db,id,actor,acc,body:b,digest,reject}));
  if(!canInteract(acc.role))deny();
  if(action==="vote")return response(await setVote(db,id,actor,b,reject));
  if(["post","voice","feed","board","edit-post","delete-post","pin-post"].includes(action))return await conversationAction(action,{db,bucket,id,actor,role:acc.role,member:acc.member,isAdmin:identity.isAdmin,body:b,doc:async()=>(await snapshot()).doc,response});
  if(action==="save"){
   if(!Array.isArray(b.ops)||b.ops.length>3500)reject(400,"更新項目過多");
   for(let i=0;i<5;i++){const t=await snapshot();if(!maySave(acc.role,acc.member,t.doc,b.ops))deny();let d;try{d=merge(t.doc,b.ops);}catch(e){reject(409,e.message);}
    checkDoc(d);const removesMember=b.ops.some(o=>o.k==="members"&&o.to===null&&!o.field);if(removesMember){const active=await all("SELECT DISTINCT member FROM membership WHERE trip=? AND member IS NOT NULL",id);if(active.some(r=>!d.members.some(m=>m.id===r.member)))reject(400,"已加入旅程的成員需先撤銷存取，才能移出名單");}
    if(JSON.stringify(d)===JSON.stringify(t.doc))return response(t);
    const memberGuard=removesMember?` AND NOT EXISTS (SELECT 1 FROM membership m WHERE m.trip=trips.id AND m.member IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$.id')=m.member))`:"";
    const write=db.prepare(`UPDATE trips SET doc=?,rev=rev+1 WHERE id=? AND rev=? AND EXISTS (SELECT 1 FROM ${tripAccess} WHERE trip=? AND actor=? AND role=? AND member IS ?)`+memberGuard)
      .bind(JSON.stringify(d),id,t.rev,id,actor,acc.role,acc.member,...(removesMember?[JSON.stringify(d.members)]:[]));
    const clean=cleanRemoved(db,id,b.ops);
    const u=clean.length?(await db.batch([write,...clean]))[0]:await write.run();
    if(u.meta.changes)return response({...t,doc:d,rev:t.rev+1});
    const current=await one(`SELECT role,member FROM ${tripAccess} WHERE trip=? AND actor=?`,id,actor);
    if(!current)reject(403,"這趟旅程的存取已撤銷");if(current.role!==acc.role||current.member!==acc.member)deny();}
   reject(409,"多位旅伴同時更新，請重試");
  }
  if(["invite","invites","revoke"].includes(action)){
   if(acc.role!=="owner")reject(403,"由旅程建立者管理邀請連結");
   if(action==="invites")return response({invites:await all("SELECT i.token AS key,i.role,i.member,i.expires, (SELECT COUNT(*) FROM membership m WHERE m.invitation=i.token AND m.trip=i.trip) AS joined FROM invites i WHERE i.trip=? ORDER BY i.rowid DESC LIMIT 100",id)});
   if(action==="revoke"){const k=b.key;if(typeof k!=="string")reject(400,"缺少邀請");
    await db.batch([db.prepare("DELETE FROM trackers WHERE trip=? AND actor IN(SELECT actor FROM membership WHERE trip=? AND invitation=?)").bind(id,id,k),db.prepare("DELETE FROM membership WHERE trip=? AND invitation=? AND role!='owner'").bind(id,k),db.prepare("DELETE FROM invites WHERE trip=? AND token=?").bind(id,k)]);return response({ok:true});}
   const role=b.role??"viewer";if(!["editor","participant","viewer"].includes(role))reject(400,"邀請權限無效");const member=b.member||null;
   if(member==="admin-"+id)reject(400,"系統管理員請使用自己的本站帳號登入");
   if(member&&!(await snapshot()).doc.members.some(m=>m.id===member))reject(400,"找不到對應旅伴");
   const token=secret();const issued=await run(`INSERT INTO invites(token,trip,role,member,expires) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM ${tripAccess} WHERE trip=? AND actor=? AND role='owner')`,await digest(token),id,role,member,now+week,id,actor);
   if(!issued.meta.changes)deny();return response({token,expires:now+week});
  }
  if(action==="locations"){
   await run("UPDATE trackers SET lat=NULL,lng=NULL,accuracy=NULL,observed=NULL WHERE trip=? AND observed<?",id,now-900000);
   const entries=await all(`SELECT member,lat,lng,accuracy,observed FROM trackers tr WHERE trip=? AND expires>? AND observed>=? AND EXISTS (SELECT 1 FROM ${tripAccess} m WHERE m.trip=tr.trip AND m.actor=tr.actor AND m.member=tr.member AND m.role IN ('owner','editor','participant')) ORDER BY observed DESC`,id,now,now-900000);const seen=new Set();
   return response({items:entries.filter(p=>!seen.has(p.member)&&seen.add(p.member)),native:!!await one("SELECT 1 FROM trackers WHERE trip=? AND actor=? AND kind='native' AND expires>?",id,actor,now)});
  }
  if(action==="geo-start"){if(!acc.member)reject(403,"請先以旅伴身分加入");const kind=b.kind==="native"?"native":"browser",token=secret();const expires=now+(kind==="native"?week:86400000);
   const writes=await db.batch([db.prepare("DELETE FROM trackers WHERE (trip=? AND actor=? AND kind=?) OR expires<?").bind(id,actor,kind,now),db.prepare(`INSERT INTO trackers(token,trip,member,actor,kind,expires) SELECT ?,trip,member,actor,?,? FROM ${tripAccess} WHERE trip=? AND actor=? AND member=? AND role IN ('owner','editor','participant')`).bind(await digest(kind==="native"?"native-basic:"+token:token),kind,expires,id,actor,acc.member)]);
   if(!writes[1].meta.changes)deny();
   return response({token,expires});
  }
  if(action==="geo-stop"){await run("DELETE FROM trackers WHERE trip=? AND actor=? AND kind=?",id,actor,b.kind==="native"?"native":"browser");return response({ok:true});}
  if(action==="geo-push")return await position(b.token,b,false,id,actor);
  if(action!=="search"&&!canPlan(acc.role))deny();
  if(action==="road"){
   const doc=(await snapshot()).doc,target=doc.stops.find(p=>p.id===b.to),mode=b.mode,profiles={driving:"car",bicycling:"bike",walking:"foot"};
   if(!target||!Object.hasOwn(profiles,mode))reject(400,"請選擇開車、步行或自行車路線");
   const sorted=schedule(doc,target.day),idx=sorted.findIndex(s=>s.id===target.id),from=sorted[idx-1];
   if(!from||from.id!==b.from||!hasCoords(from)||!hasCoords(target))reject(400,"請先補齊同日相鄰兩站的座標");
   const key=roadKey(from,target,mode),cacheKey="road:"+key,cached=await one("SELECT payload FROM place_cache WHERE query=? AND saved>?",cacheKey,now-week*4);if(cached)return response({road:JSON.parse(cached.payload)});
   const grant=await run("INSERT INTO place_cache(query,payload,saved) VALUES('__road__','',?) ON CONFLICT(query) DO UPDATE SET saved=excluded.saved WHERE place_cache.saved<?",now,now-1100);if(!grant.meta.changes)reject(429,"正在計算其他路線，請稍候一秒再試");
   const endpoint="https://routing.openstreetmap.de/routed-"+profiles[mode]+"/route/v1/driving/"+key.split(":")[1]+"?overview=simplified&geometries=geojson&steps=false";
   try{const res=await fetch(endpoint,{headers:{"User-Agent":"RoamJournal/1.0 ("+url.origin+")","Accept":"application/json"},signal:AbortSignal.timeout(8000)});if(!res.ok)throw Error();const rr=(await res.json()).routes?.[0];if(!rr?.geometry?.coordinates?.length)throw Error();const raw=rr.geometry.coordinates,step=Math.max(1,Math.ceil(raw.length/300)),coords=raw.filter((_,i)=>i%step===0||i===raw.length-1);const road={key,minutes:Math.max(1,Math.round(rr.duration/60)),meters:Math.round(rr.distance),coords:coords.map(c=>[+c[0].toFixed(5),+c[1].toFixed(5)])};if(road.coords.length<2)throw Error();await run("INSERT INTO place_cache VALUES(?,?,?) ON CONFLICT(query) DO UPDATE SET payload=excluded.payload,saved=excluded.saved",cacheKey,JSON.stringify(road),now);return response({road});}catch{reject(503,"目前無法取得道路路線，可繼續使用距離估時或開啟地圖導航");}
  }
  if(action==="search"){
   const q=String(b.query||"").trim().slice(0,140);if(q.length<2)reject(400,"請輸入至少兩個字");const cacheKey="place:"+q;const cached=await one("SELECT payload FROM place_cache WHERE query=? AND saved>?",cacheKey,now-week*4);if(cached)return response({items:JSON.parse(cached.payload)});
   const lock=await run("INSERT INTO place_cache(query,payload,saved) VALUES('__rate__','',?) ON CONFLICT(query) DO UPDATE SET saved=excluded.saved WHERE place_cache.saved<?",now,now-1100);if(!lock.meta.changes)reject(429,"地點查詢中，請稍候一秒再試");
   const u=new URL("https://nominatim.openstreetmap.org/search");u.searchParams.set("q",q);u.searchParams.set("format","jsonv2");u.searchParams.set("limit","5");u.searchParams.set("accept-language","zh-TW,zh,en");
   try{const r=await fetch(u,{headers:{"User-Agent":"RoamJournal/1.0 ("+url.origin+")","Accept":"application/json"},signal:AbortSignal.timeout(6500)});if(!r.ok)throw Error();const items=(await r.json()).map(p=>({name:p.name||p.display_name.split(",")[0],label:p.display_name,lat:Number(p.lat),lng:Number(p.lon)}));await run("INSERT INTO place_cache VALUES(?,?,?) ON CONFLICT(query) DO UPDATE SET payload=excluded.payload,saved=excluded.saved",cacheKey,JSON.stringify(items),now);return response({items});}catch{reject(503,"目前無法查詢地點，可貼上地圖網址或輸入經緯度");}
  }
  reject(404,"找不到操作");
 }catch(e){return response({code:e.code==="operation_denied"?e.code:undefined,error:e.status?e.message:(/D1_|SQLITE|database|fetch failed/i.test(e.message)?"同步服務暫時忙碌":e.message||"無法完成操作")},e.status||400);}
}
