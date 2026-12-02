import {tripAccess,cleanDeletedAudio} from "./trip-management.js";
import {canPlan,canManagePost} from "../public/js/permissions.js";

const fail = (status,message) => { throw Object.assign(new Error(message),{status}); };
const maxSamples = 16000 * 30;
function textValue(value, limit, label) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > limit) fail(400,label);
  return value.trim();
}
function meeting(input) {
  const place = textValue(input.place,200,"請填寫會合地點或地址");
  const when = input.when;
  if (typeof when !== "string" || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(when) ||
      !Number.isFinite(Date.parse(when+"Z")) || new Date(when+"Z").toISOString().slice(0,16) !== when) {
    fail(400,"請確認會合日期與時間");
  }
  const lat = input.lat ?? null, lng = input.lng ?? null;
  if ((lat !== null || lng !== null) && !(Number.isFinite(lat) && Math.abs(lat)<=90 && Number.isFinite(lng) && Math.abs(lng)<=180)) fail(400,"會合座標無效");
  return {place,when,lat,lng};
}
function unpackRecording(value) {
  if (typeof value !== "string" || value.length > Math.ceil((44 + maxSamples*2)/3)*4) fail(413,"語音留言最長 30 秒");
  let bytes;
  try { bytes=Uint8Array.from(atob(value), c=>c.charCodeAt(0)); } catch { fail(400,"語音檔案無效"); }
  if (bytes.length < 46 || bytes.length>44+maxSamples*2 || bytes.length%2) fail(400,"語音長度無效");
  const view=new DataView(bytes.buffer);
  // The recorder produces mono PCM at 16 kHz with a canonical 44-byte WAV header.
  if (view.getUint32(0)!==0x52494646 || view.getUint32(4,true)!==bytes.length-8 ||
      view.getUint32(8)!==0x57415645 || view.getUint32(12)!==0x666d7420 || view.getUint32(16,true)!==16 ||
      view.getUint16(20,true)!==1 || view.getUint16(22,true)!==1 || view.getUint32(24,true)!==16000 ||
      view.getUint32(28,true)!==32000 || view.getUint16(32,true)!==2 || view.getUint16(34,true)!==16 ||
      view.getUint32(36)!==0x64617461 || view.getUint32(40,true)!==bytes.length-44) fail(400,"無法讀取這段錄音，請重新錄製");
  return bytes;
}
const messageFields="seq,member,author_name AS author,created,kind,detail,version,pin_rank AS rank";
const groupWhere=kind=>kind==="meet"?"kind='meet'":"kind IN ('text','voice')";
const decodeRow=row=>({...row,detail:JSON.parse(row.detail)});
const postGrant=`EXISTS (SELECT 1 FROM ${tripAccess} AS m WHERE m.trip=trip_posts.trip AND m.actor=? AND (m.role IN ('owner','editor') OR (m.role='participant' AND m.member=trip_posts.member)))`;
const pinGrant=`EXISTS (SELECT 1 FROM ${tripAccess} AS m WHERE m.trip=trip_posts.trip AND m.actor=? AND m.role IN ('owner','editor'))`;
const changed=()=>fail(409,"內容或排序剛有更新，請依最新內容再試一次");

async function readSection(query,id,kind,page=0) {
  if(!Number.isSafeInteger(page)||page<0)fail(400,"頁次無效");
  const size=20,where="trip=? AND ready=1 AND "+groupWhere(kind);
  const counts=await query("SELECT COUNT(*) AS total,COUNT(CASE WHEN pin_rank>0 THEN 1 END) AS pinned FROM trip_posts WHERE "+where,id).first();
  const pages=Math.max(1,Math.ceil(counts.total/size));
  const current=Math.min(page,pages-1);
  const {results}=await query("SELECT "+messageFields+" FROM trip_posts WHERE "+where+" ORDER BY pin_rank DESC,seq DESC LIMIT ? OFFSET ?",id,size,current*size).all();
  return {items:results.map(decodeRow),page:current,pages,total:counts.total,pinned:counts.pinned,offset:current*size};
}

async function retireVoices(query,bucket,id) {
  if(!bucket)return;
  // A legacy recording may still belong to a second post. Only retire unreferenced objects.
  const {results}=await query("SELECT object_key FROM retired_voices v WHERE trip=? AND NOT EXISTS (SELECT 1 FROM trip_posts p WHERE p.trip=v.trip AND p.audio_key=v.object_key) LIMIT 12",id).all();
  for(const {object_key:key} of results) {
    try {await bucket.delete(key);await query("DELETE FROM retired_voices WHERE trip=? AND object_key=?",id,key).run();}
    catch {return;} // The next board refresh retries transient storage failures.
  }
}

async function setPin(query,id,actor,row,body) {
  if(!Number.isSafeInteger(body.rank)||body.rank<0)fail(400,"置頂排序無效");
  if(body.rank!==row.rank)changed();
  const group=groupWhere(row.kind), target=" WHERE trip=? AND seq=? AND ready=1 AND pin_rank=? AND "+pinGrant;
  let result;
  if(body.move==="pin"||body.move==="unpin") {
    const pin=body.move==="pin";
    if(pin===(row.rank>0))return;
    const value=pin?"(SELECT COALESCE(MAX(pin_rank),0)+1 FROM trip_posts WHERE trip=? AND ready=1 AND "+group+")":"0";
    result=await query("UPDATE trip_posts SET pin_rank="+value+target,...(pin?[id]:[]),id,row.seq,row.rank,actor).run();
  } else if(body.move==="up"||body.move==="down") {
    if(!row.rank)fail(400,"請先置頂這則內容");
    const neighbor=body.move==="up"?"LAG":"LEAD";
    const sql="WITH pins AS MATERIALIZED (SELECT seq,pin_rank,"+neighbor+"(seq) OVER w AS peer,"+neighbor+"(pin_rank) OVER w AS peer_rank FROM trip_posts WHERE trip=? AND ready=1 AND pin_rank>0 AND "+group+" WINDOW w AS (ORDER BY pin_rank DESC,seq DESC)), "+
      "moving AS MATERIALIZED (SELECT * FROM pins WHERE seq=? AND pin_rank=? AND peer IS NOT NULL) "+
      "UPDATE trip_posts SET pin_rank=CASE seq WHEN ? THEN (SELECT peer_rank FROM moving) ELSE (SELECT pin_rank FROM moving) END "+
      "WHERE trip=? AND seq IN (SELECT seq FROM moving UNION ALL SELECT peer FROM moving) AND "+pinGrant;
    result=await query(sql,id,row.seq,row.rank,row.seq,id,actor).run();
  } else fail(400,"排序操作無效");
  if(!result.meta.changes)changed();
}

export async function conversationAction(action,{db,bucket,id,actor,role,member,isAdmin,body,doc,response}) {
  const query = (sql,...args) => db.prepare(sql).bind(...args);
  if(action==="board") {
    const [meetings,messages]=await Promise.all([readSection(query,id,"meet",body.meetingPage),readSection(query,id,"text",body.messagePage)]);
    await retireVoices(query,bucket,id);
    return response({meetings,messages});
  }
  if(["edit-post","delete-post","pin-post"].includes(action)) {
    if(!Number.isSafeInteger(body.seq)||body.seq<1)fail(400,"留言編號無效");
    const row=await query("SELECT "+messageFields+",audio_key FROM trip_posts WHERE trip=? AND seq=? AND ready=1",id,body.seq).first();
    if(!row)fail(404,"這則內容已移除");
    if(action==="pin-post") {
      if(!canPlan(role))fail(403,"只有建立者與可編輯旅伴能設定置頂順序");
      await setPin(query,id,actor,row,body);
      return response({ok:true});
    }
    if(!canManagePost(role,member,row))fail(403,"你只能修改或刪除自己的內容");
    if(body.version!==row.version)changed();
    const where=" WHERE trip=? AND seq=? AND ready=1 AND version=? AND "+postGrant;
    const guard=[id,row.seq,row.version,actor];
    let change,newKey=null;
    if(action==="delete-post") {
      change=query("UPDATE trip_posts SET ready=-1,detail='{}',audio_key=NULL,pin_rank=0,version=version+1"+where,...guard);
    } else {
      let detail;
      if(row.kind==="text")detail={text:textValue(body.text,2000,"請輸入 1 至 2,000 字的留言")};
      else if(row.kind==="meet")detail=meeting(body);
      else {
        if(!bucket)fail(503,"語音服務暫時無法連線");
        const bytes=unpackRecording(body.audio);
        newKey="voice/"+id+"/edits/"+row.seq+"/"+crypto.randomUUID();
        try {await bucket.put(newKey,bytes,{httpMetadata:{contentType:"audio/wav"}});}
        catch {fail(503,"新錄音尚未儲存，請保留此視窗並重試");}
        detail={seconds:(bytes.length-44)/32000};
      }
      change=query("UPDATE trip_posts SET detail=?,audio_key=?,version=version+1"+where,JSON.stringify(detail),newKey,...guard);
    }
    const operations=[];
    if(row.audio_key)operations.push(query("INSERT OR IGNORE INTO retired_voices(trip,object_key) SELECT trip,audio_key FROM trip_posts"+where,...guard));
    operations.push(change);
    let applied=false;
    try {
      const result=await db.batch(operations);
      applied=result.at(-1).meta.changes>0;
      if(!applied)changed();
    } finally {
      if(newKey&&!applied)await query("INSERT OR IGNORE INTO retired_voices(trip,object_key) VALUES(?,?)",id,newKey).run();
      if(row.audio_key)await retireVoices(query,bucket,id);
    }
    return response({ok:true,version:row.version+1});
  }
  if (action === "feed") {
    const before=body.before ?? Number.MAX_SAFE_INTEGER;
    if (!Number.isSafeInteger(before) || before<1) fail(400,"無效的留言頁次");
    const {results}=await query("SELECT seq,member,author_name AS author,created,kind,detail FROM trip_posts WHERE trip=? AND ready=1 AND seq<? ORDER BY seq DESC LIMIT 31",id,before).all();
    return response({items:results.slice(0,30).map(r=>({...r,detail:JSON.parse(r.detail)})),more:results.length>30});
  }
  if (action === "voice") {
    if (!Number.isSafeInteger(body.seq)) fail(400,"無效的語音留言");
    const row=await query("SELECT audio_key,version FROM trip_posts WHERE trip=? AND seq=? AND kind='voice' AND ready=1",id,body.seq).first();
    if (!row) fail(404,"找不到語音留言");
    if(body.version!=null&&body.version!==row.version)changed();
    if (!bucket) fail(503,"語音服務暫時無法連線");
    const obj=await bucket.get(row.audio_key);
    if (!obj) fail(404,"找不到語音檔案");
    return new Response(obj.body,{headers:{"Content-Type":"audio/wav","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
  }
  const requestId=body.requestId, kind=body.kind;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(requestId||"")) fail(400,"留言編號無效");
  let detail, bytes=null, audioKey=null;
  if (kind==="text") detail={text:textValue(body.text,2000,"請輸入 1 至 2,000 字的留言")};
  else if (kind==="meet") detail=meeting(body);
  else if (kind==="voice") {
    if (!bucket) fail(503,"語音服務暫時無法連線");
    bytes=unpackRecording(body.audio);
    detail={seconds:(bytes.length-44)/32000};
    const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
    audioKey="voice/"+id+"/"+member+"/"+requestId+"/"+Array.from(digest,b=>b.toString(16).padStart(2,"0")).join("");
  } else fail(400,"留言類型無效");
  const author=(await doc()).members.find(m=>m.id===member)||(isAdmin?{name:"系統管理員"}:null);
  if (!author) fail(403,"請先以具名旅伴的身分加入");
  const detailJSON=JSON.stringify(detail);
  await query(`INSERT INTO trip_posts(trip,member,request_id,author_name,created,kind,detail,audio_key,ready) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM ${tripAccess} WHERE trip=? AND actor=? AND member=? AND role IN ('owner','editor','participant')) ON CONFLICT(trip,member,request_id) DO NOTHING`,id,member,requestId,author.name,Date.now(),kind,detailJSON,audioKey,bytes?0:1,id,actor,member).run();
  const row=await query("SELECT seq,kind,detail,audio_key,ready FROM trip_posts WHERE trip=? AND member=? AND request_id=?",id,member,requestId).first();
  if (!row) fail(403,"你的旅程存取權已變更");
  if(row.ready<0)fail(410,"這則留言已刪除");
  const legacyKey=bytes?audioKey.replace("/"+member+"/"+requestId+"/","/"+requestId+"/"):null;
  if (row.kind!==kind || row.detail!==detailJSON || (row.audio_key!==audioKey && row.audio_key!==legacyKey)) fail(409,"留言內容已變更，請重新送出");
  if (bytes && !row.ready) {
    try { await bucket.put(row.audio_key,bytes,{httpMetadata:{contentType:"audio/wav"}}); }
    catch { fail(503,"錄音尚未送出，請保留此視窗並重試"); }
    const done=await query("UPDATE trip_posts SET ready=1 WHERE seq=? AND trip=? AND ready=0",row.seq,id).run();
    if(!done.meta.changes&&!await query("SELECT 1 FROM trip_posts WHERE trip=? AND seq=? AND ready=1 AND audio_key=?",id,row.seq,row.audio_key).first()){
      await query("INSERT OR IGNORE INTO retired_voices(trip,object_key) VALUES(?,?)",id,row.audio_key).run();
      await cleanDeletedAudio(db,bucket);fail(410,"這則留言或旅程已移除");
    }
  }
  return response({seq:row.seq});
}
