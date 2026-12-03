import {checkDoc} from "../public/js/model.js";
import {copyTripPlan} from "./copy-trip-plan.js";

// The actual creator stays in membership. Reading a trip as site administrator
// does not add a traveler, change the creator or affect the expense split.
export const tripAccess = `(
  SELECT m.trip,m.actor,m.role,m.member FROM membership m
  WHERE NOT EXISTS (SELECT 1 FROM system_admin a WHERE a.slot=1 AND a.actor=m.actor)
  UNION ALL
  SELECT t.id,a.actor,'owner',COALESCE(m.member,'admin-'||t.id)
  FROM system_admin a CROSS JOIN trips t LEFT JOIN membership m ON m.trip=t.id AND m.actor=a.actor
  WHERE a.slot=1
)`;
const adminGrant="EXISTS (SELECT 1 FROM system_admin WHERE slot=1 AND actor=?)";
const createGrant=adminGrant+" OR EXISTS (SELECT 1 FROM membership m JOIN trips t ON t.id=m.trip WHERE m.actor=? AND m.role='editor')";
const uuid=/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

export async function permissions(db,actor,identity,digest) {
  const canCreate=identity.isAdmin||!!await db.prepare("SELECT 1 FROM membership m JOIN trips t ON t.id=m.trip WHERE m.actor=? AND m.role='editor' LIMIT 1").bind(actor).first();
  return {...identity,canCreate,scope:await digest("cache:"+actor)};
}

export async function listTrips(db,actor) {
  const {results}=await db.prepare(`SELECT t.id,json_extract(t.doc,'$.name') AS name,
    json_extract(t.doc,'$.start') AS start,json_extract(t.doc,'$.days') AS days,t.locked,a.role,
    EXISTS (SELECT 1 FROM membership m WHERE m.trip=t.id AND m.actor=a.actor AND m.role='owner') AS creator
    FROM ${tripAccess} a JOIN trips t ON t.id=a.trip WHERE a.actor=? ORDER BY t.rowid DESC`).bind(actor).all();
  return results.map(r=>({...r,locked:!!r.locked,creator:!!r.creator}));
}

async function insertNewTrip(db,actor,id,doc,ownerMember,source=null) {
  const q=(sql,...args)=>db.prepare(sql).bind(...args);
  const guard=source?` AND EXISTS (SELECT 1 FROM ${tripAccess} a JOIN trips s ON s.id=a.trip
    WHERE s.id=? AND s.rev=? AND a.actor=? AND a.member IS ? AND a.role IN ('owner','editor'))`:"";
  const sourceArgs=source?[source.id,source.rev,actor,source.member]:[];
  const [created]=await db.batch([
    q(`INSERT OR IGNORE INTO trips(id,doc,rev,created_by)
      SELECT ?,?,1,? WHERE (${createGrant}) AND NOT EXISTS (SELECT 1 FROM deleted_trips WHERE id=?)`+guard,
      id,JSON.stringify(doc),actor,actor,actor,id,...sourceArgs),
    q(`INSERT OR IGNORE INTO membership(trip,actor,role,member)
      SELECT id,created_by,'owner',? FROM trips WHERE id=? AND created_by=?
      AND EXISTS (SELECT 1 FROM json_each(doc,'$.members') m WHERE json_extract(m.value,'$.id')=?)`,ownerMember,id,actor,ownerMember)
  ]);
  return !!created.meta.changes;
}

export async function createTrip(db,actor,body,reject) {
  const {id,doc}=body;
  if (!uuid.test(id||"")) reject(400,"旅程編號無效");
  checkDoc(doc);
  const q=(sql,...args)=>db.prepare(sql).bind(...args);
  const created=await insertNewTrip(db,actor,id,doc,doc.members[0].id);
  if (created || await q("SELECT 1 FROM membership WHERE trip=? AND actor=? AND role='owner'",id,actor).first()) return {ok:true,id};
  if (await q("SELECT 1 WHERE "+createGrant,actor,actor).first()) reject(409,"這個旅程編號已使用，請重新新增旅程");
  reject(403,"只有系統管理員與已獲編輯授權的旅伴可以新增旅程");
}

export async function copyTrip(db,actor,body,digest,reject) {
  const {sourceId,requestId}=body;
  if(typeof sourceId!=="string"||!uuid.test(sourceId)||typeof requestId!=="string"||!uuid.test(requestId))
    reject(400,"請從旅程清單重新開啟複製視窗");
  // One confirmation produces one destination, including concurrent submissions
  // and retries after the response is lost. No reference to the source is stored.
  const h=await digest("copy-trip:"+actor+":"+sourceId+":"+requestId.toLowerCase());
  const id=[h.slice(0,8),h.slice(8,12),"8"+h.slice(13,16),"8"+h.slice(17,20),h.slice(20,32)].join("-");
  const q=(sql,...args)=>db.prepare(sql).bind(...args);
  const alreadyCreated=()=>q(`SELECT 1 FROM trips t JOIN membership m ON m.trip=t.id AND m.actor=t.created_by
    WHERE t.id=? AND t.created_by=? AND m.role='owner'`,id,actor).first();
  if(await alreadyCreated())return {id};
  for(let attempt=0;attempt<3;attempt++){
    const source=await q(`SELECT t.id,t.doc,t.rev,a.member FROM trips t JOIN ${tripAccess} a ON a.trip=t.id
      WHERE t.id=? AND a.actor=? AND a.role IN ('owner','editor') AND (${createGrant})`,sourceId,actor,actor,actor).first();
    if(!source)reject(403,"複製旅程需要新增旅程權限及來源旅程的編輯權限");
    const {doc,ownerMember}=copyTripPlan(JSON.parse(source.doc),source.member,body);
    if(await insertNewTrip(db,actor,id,doc,ownerMember,source)||await alreadyCreated())return {id};
    if(await q("SELECT 1 FROM deleted_trips WHERE id=?",id).first())reject(409,"這份副本已刪除。如需再次複製，請重新開啟複製視窗。");
  }
  reject(409,"來源旅程正在更新，請稍後再試");
}

export async function setTripLock(db,actor,identity,body,reject) {
  if (!identity.isAdmin) reject(403,"只有系統管理員可以鎖定或解除保護");
  const {id,locked}=body;
  if (typeof locked!=="boolean") reject(400,"請指定防刪保護狀態");
  const state=Number(locked);
  await db.prepare(`UPDATE trips SET locked=?,rev=rev+1 WHERE id=? AND locked<>? AND ${adminGrant}`).bind(state,id,state,actor).run();
  const current=await db.prepare("SELECT locked FROM trips WHERE id=?").bind(id).first();
  if (!current) reject(404,"這趟旅程已移除");
  return {locked:!!current.locked};
}

// Deletions revoke every link and tracker in the same transaction as the trip.
// The small tombstone also prevents an old offline client from recreating it.
export async function deleteTrip(db,bucket,actor,id,reject) {
  const q=(sql,...args)=>db.prepare(sql).bind(...args);
  const marked="EXISTS (SELECT 1 FROM deleted_trips WHERE id=? AND deleted_by=?)";
  const args=[id,actor];
  const statements=[
    q(`INSERT OR IGNORE INTO deleted_trips(id,deleted_by) SELECT t.id,? FROM trips t
      WHERE t.id=? AND t.locked=0 AND EXISTS
      (SELECT 1 FROM ${tripAccess} a WHERE a.trip=t.id AND a.actor=? AND a.role='owner')`,actor,id,actor),
    q(`INSERT OR IGNORE INTO retired_voices(trip,object_key)
      SELECT trip,audio_key FROM trip_posts WHERE trip=? AND audio_key IS NOT NULL AND ${marked}`,id,...args)
  ];
  for (const table of ["trackers","invites","membership","member_access","favorite_votes","trip_posts"])
    statements.push(q(`DELETE FROM ${table} WHERE trip=? AND ${marked}`,id,...args));
  statements.push(q(`DELETE FROM trips WHERE id=? AND ${marked}`,id,...args));
  await db.batch(statements);
  if (await q("SELECT 1 FROM deleted_trips WHERE id=? AND deleted_by=?",...args).first()) {
    await cleanDeletedAudio(db,bucket);
    return {ok:true};
  }
  const row=await q(`SELECT t.locked,a.role FROM trips t JOIN ${tripAccess} a ON a.trip=t.id WHERE t.id=? AND a.actor=?`,id,actor).first();
  if (row?.role==="owner"&&row.locked) reject(409,"旅程已鎖定保護，請由系統管理員先解除鎖定");
  reject(403,"只有系統管理員或這趟旅程的建立者可刪除旅程");
}

export async function cleanDeletedAudio(db,bucket) {
  if(!bucket)return;
  try {
    for(let batch=0;batch<8;batch++){
      const {results}=await db.prepare(`SELECT DISTINCT v.object_key FROM retired_voices v JOIN deleted_trips d ON d.id=v.trip
        WHERE NOT EXISTS (SELECT 1 FROM trip_posts p WHERE p.audio_key=v.object_key) LIMIT 500`).bind().all();
      if(!results.length)return;
      const keys=results.map(r=>r.object_key);
      await bucket.delete(keys);
      await db.prepare(`DELETE FROM retired_voices WHERE trip IN (SELECT id FROM deleted_trips)
        AND object_key IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(keys)).run();
      if(keys.length<500)return;
    }
  } catch { /* A later directory visit retries storage failures and remaining batches. */ }
}
