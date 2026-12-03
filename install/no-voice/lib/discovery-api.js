import {checkDoc,samePlace} from "../public/js/model.js";
import {publicFields,seedPlaces,tripPlace} from "../public/js/curated-places.js";
import {canInteract} from "../public/js/permissions.js";
import {tripAccess} from "./trip-management.js";

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const adminGrant="EXISTS (SELECT 1 FROM system_admin WHERE slot=1 AND actor=?)";
const submitGrant="("+adminGrant+" OR EXISTS (SELECT 1 FROM membership m JOIN trips t ON t.id=m.trip WHERE m.actor=? AND m.trip=? AND m.role IN ('owner','editor','participant')))";
const pageSize=60;
const pageCursor=value=>Number.isSafeInteger(value)&&value>0?value:0;
async function published(q,key){
 const row=await q("SELECT content,revision FROM curated_places WHERE key=?",key).first();
 if(row)return {place:{...JSON.parse(row.content),key},revision:row.revision};
 const seed=seedPlaces.find(p=>p.key===key);
 return seed?{place:seed,revision:0}:null;
}
function withSuggestion(existing,submission){
 const tags=[...new Set([...existing.tags,...submission.tags])];
 const tips=[...new Set([...(existing.tips||[]),submission.note])].filter(note=>note!==existing.note);
 if(tags.length>80||tips.length>60)throw Error("這個景點的補充內容已滿，請退回投稿並說明原因");
 return {...existing,tags,tips,address:existing.address||submission.address};
}
async function review({q,db,actor,b,now,reject}){
 const {requestId,revision,decision}=b;
 if(!uuid.test(requestId)||!Number.isInteger(revision)||!["publish","return","merge"].includes(decision))reject(400,"請選擇投稿與審核結果");
 const status={publish:"published",return:"returned",merge:"merged"}[decision];
 const target=decision==="publish"?"spot-"+requestId:decision==="merge"?b.target:null;
 if(decision==="merge"&&(typeof target!=="string"||!target||target.length>100))reject(400,"請選擇要合併的精選景點");
 const feedback=typeof b.feedback==="string"?b.feedback.trim():"";
 if(feedback.length>400||(decision==="return"&&!feedback))reject(400,"請填寫 1 到 400 字的退回原因");
 const row=await q("SELECT status,revision,content,target,feedback FROM place_submissions WHERE id=?",requestId).first();
 if(!row)reject(404,"找不到這筆投稿");
 if(row.status===status&&row.revision===revision+1&&row.target===target&&row.feedback===feedback)return {reviewStatus:status,target};
 if(row.status!=="pending"||row.revision!==revision)reject(409,"這筆投稿的審核狀態已更新，請重新整理");
 const pending="EXISTS (SELECT 1 FROM place_submissions WHERE id=? AND status='pending' AND revision=?)";
 const guard="status='pending' AND revision=? AND "+adminGrant;
 const mark="UPDATE place_submissions SET status=?,target=?,feedback=?,updated=?,revision=revision+1 WHERE id=? AND "+guard;
 const markArgs=[status,target,feedback,now,requestId,revision,actor];
 if(decision==="return"){
   const update=await q(mark,...markArgs).run();
   if(!update.meta.changes)reject(409,"審核狀態已更新，請重新整理");
   return {reviewStatus:status,target};
 }
 const submission=JSON.parse(row.content);
 const destination=decision==="merge"?await published(q,target):null;
 if(decision==="merge"&&!destination)reject(404,"找不到要合併的精選景點");
 const content=JSON.stringify(destination?withSuggestion(destination.place,submission):{...submission,tips:[]});
 const destRev=destination?.revision||0;
 const write=q(`INSERT INTO curated_places(key,content,revision,last_review)
   SELECT ?,?,1,? WHERE ${pending} AND ${adminGrant}
   ON CONFLICT(key) DO UPDATE SET content=excluded.content,revision=curated_places.revision+1,last_review=excluded.last_review
   WHERE curated_places.revision=?`,target,content,requestId,requestId,revision,actor,destRev);
 const [,result]=await db.batch([write,q(mark+" AND EXISTS (SELECT 1 FROM curated_places WHERE key=? AND last_review=?)",...markArgs,target,requestId)]);
 if(!result.meta.changes)reject(409,"景點或投稿已由另一個視窗更新，請重新檢視");
 return {reviewStatus:status,target};
}
async function recommend({q,actor,id,b,reject}){
 const row=await published(q,typeof b.key==="string"?b.key:"");
 if(!row)reject(404,"這個景點尚未上架");
 for(let tryCount=0;tryCount<5;tryCount++){
   const current=await q(`SELECT t.doc,t.rev,a.role,a.member FROM trips t JOIN ${tripAccess} a ON a.trip=t.id WHERE t.id=? AND a.actor=?`,id,actor).first();
   if(!current||!canInteract(current.role))reject(403,"需有這趟旅程的互動權限才能推薦");
   const doc=JSON.parse(current.doc),favorite="discovery-"+row.place.key;
   const existing=doc.favorites.find(p=>p.id===favorite||samePlace(p,row.place));
   if(existing)return {favorite:existing.id,added:false};
   doc.favorites.push({...tripPlace(row.place),id:favorite,recommendedBy:current.member});
   checkDoc(doc);
   const result=await q(`UPDATE trips SET doc=?,rev=rev+1 WHERE id=? AND rev=? AND EXISTS
     (SELECT 1 FROM ${tripAccess} WHERE trip=? AND actor=? AND member IS ? AND role IN ('owner','editor','participant'))`,
     JSON.stringify(doc),id,current.rev,id,actor,current.member).run();
   if(result.meta.changes)return {favorite,added:true};
 }
 reject(409,"旅程正在更新，請再試一次");
}

export async function discoveryAction(action,{db,actor,identity,b,reject}){
 const q=(sql,...args)=>db.prepare(sql).bind(...args),id=typeof b.id==="string"?b.id:"",now=Date.now();
 const admin=identity.isAdmin;
 if(action==="curated-review"||action==="curated-queue"){
   if(!admin)reject(403,"只有系統管理員能審核精選景點");
   if(action==="curated-review")return review({q,db,actor,b,now,reject});
 }
 const membership=!admin&&await q("SELECT role FROM membership m JOIN trips t ON t.id=m.trip WHERE m.trip=? AND m.actor=?",id,actor).first();
 if(!admin&&!membership)reject(403,"請先加入旅程，再使用探索景點");
 if(action==="curated-list"){
   const after=pageCursor(b.after);
   const {results}=await q("SELECT rowid AS cursor,key,content FROM curated_places WHERE rowid>? ORDER BY rowid LIMIT ?",after,pageSize+1).all();
   const rows=results.slice(0,pageSize),entries=new Map((after?[]:seedPlaces).map(p=>[p.key,p]));
   for(const r of rows)entries.set(r.key,{...JSON.parse(r.content),key:r.key});
   return {items:[...entries.values()],next:results.length>pageSize?rows.at(-1).cursor:null};
 }
 if(!admin&&!canInteract(membership.role))reject(403,"唯讀訪客可瀏覽已上架的精選景點");
 if(action==="curated-recommend")return recommend({q,actor,id,b,reject});
 if(action==="curated-queue"||action==="curated-mine"){
   const before=pageCursor(b.before),isQueue=action==="curated-queue";
   const {results}=await q("SELECT rowid AS cursor,id,content,status,revision,target,feedback,updated FROM place_submissions WHERE "+
     (isQueue?"status='pending'":"actor=?")+(before?" AND rowid<?":"")+" ORDER BY rowid DESC LIMIT ?",
     ...(isQueue?[]:[actor]),...(before?[before]:[]),pageSize+1).all();
   const rows=results.slice(0,pageSize);
   return {items:rows.map(({cursor,content,...r})=>({...r,place:JSON.parse(content)})),next:results.length>pageSize?rows.at(-1).cursor:null};
 }
 if(action==="curated-resubmit"){
   if(!uuid.test(b.requestId)||!Number.isInteger(b.revision))reject(400,"投稿編號無效");
   const content=JSON.stringify(publicFields(b.place));
   const result=await q("UPDATE place_submissions SET content=?,status='pending',feedback='',target=NULL,updated=?,revision=revision+1 WHERE id=? AND actor=? AND status='returned' AND revision=? AND "+submitGrant,
     content,now,b.requestId,actor,b.revision,actor,actor,id).run();
   if(!result.meta.changes){
     const prior=await q("SELECT 1 FROM place_submissions WHERE id=? AND actor=? AND status='pending' AND revision=? AND content=?",b.requestId,actor,b.revision+1,content).first();
     if(!prior)reject(409,"只能重新送出自己的退回投稿，請重新開啟我的投稿");
   }
   return {reviewStatus:"pending"};
 }
 if(action!=="curated-submit")reject(404,"找不到精選庫操作");
 const items=b.items;
 if(!Array.isArray(items)||!items.length||items.length>20||new Set(items.map(i=>i?.requestId)).size!==items.length)reject(400,"每次可投稿 1 至 20 個不同景點");
 const entries=items.map(item=>{
   if(!uuid.test(item?.requestId))reject(400,"投稿編號無效");
   return {id:item.requestId,content:JSON.stringify(publicFields(item.place))};
 });
 const placeholders=entries.map(()=>"?").join(","),ids=entries.map(e=>e.id);
 const lookup=async()=>(await q("SELECT id,actor,content,status FROM place_submissions WHERE id IN ("+placeholders+")",...ids).all()).results;
 const check=rows=>{if(rows.some(r=>r.actor!==actor||r.content!==entries.find(e=>e.id===r.id).content))reject(409,"這個投稿編號已被使用，請重新開啟投稿表單");};
 check(await lookup());
 await db.batch(entries.map(e=>q("INSERT OR IGNORE INTO place_submissions(id,actor,content,status,created,updated) SELECT ?,?,?,'pending',?,? WHERE "+submitGrant,e.id,actor,e.content,now,now,actor,actor,id)));
 const records=await lookup();check(records);
 if(records.length!==entries.length)reject(403,"旅程互動權限已變更，請重新載入");
 return {items:records.map(({id,status})=>({id,status}))};
}
