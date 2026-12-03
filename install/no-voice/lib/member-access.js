import {tripAccess} from "./trip-management.js";
import {assignableRoles, canPlan, roleRank} from "../public/js/permissions.js";
import {checkDoc, uid} from "../public/js/model.js";

export const guestKey = async (id,actor,digest) => "u"+(await digest(id+actor)).slice(0,24);
const guestName = key => "訪客 "+key.slice(-6).toUpperCase();
const strongest = roles => roles.reduce((a,b) => roleRank[b]>roleRank[a]?b:a, "viewer");

async function roster(db,id,actor,digest) {
  const [trip, members, assigned, invites] = await Promise.all([
    db.prepare("SELECT doc,rev FROM trips WHERE id=?").bind(id).first(),
    db.prepare(`SELECT e.member,e.actor,e.role,EXISTS(SELECT 1 FROM system_admin a WHERE a.actor=e.actor AND a.slot=1) AS admin
      FROM ${tripAccess} e WHERE e.trip=?`).bind(id).all(),
    db.prepare("SELECT member,role,stamp FROM member_access WHERE trip=?").bind(id).all(),
    db.prepare("SELECT member,role FROM invites WHERE trip=? AND member IS NOT NULL AND expires>?").bind(id,Date.now()).all()
  ]);
  const doc=JSON.parse(trip.doc), entries=new Map(doc.members.map(m=>[m.id,{id:m.id,name:m.name,roles:[],joined:false,self:false}]));
  for (const m of members.results) {
    const key=m.member || await guestKey(id,m.actor,digest);
    if(m.admin&&!entries.has(key))continue;
    const row=entries.get(key) || {id:key,name:guestName(key),roles:[],joined:false,self:false};
    if(m.admin)row.admin=true;
    row.roles.push(m.role); row.joined=true; row.self ||= m.actor===actor;
    if (!m.member) row.guestActor=m.actor;
    entries.set(key,row);
  }
  for (const i of invites.results) entries.get(i.member)?.roles.push(i.role);
  for (const a of assigned.results) {
    const row=entries.get(a.member);
    if (row) {row.assigned=a.role;row.stamp=a.stamp;}
  }
  for (const row of entries.values())
    row.role=row.roles.includes("owner")?"owner":row.assigned || strongest(row.roles);
  return {doc,rev:trip.rev,entries};
}

export async function manageAccess(action,{db,id,actor,acc,body,digest,reject}) {
  if (!canPlan(acc.role)) reject(403,"只有建立者與可編輯旅伴能管理權限");
  const {doc,rev,entries}=await roster(db,id,actor,digest);
  if (action==="access-list") return {items:Array.from(entries.values(),r=>({
    id:r.id,name:r.name,role:r.role,isAdmin:!!r.admin,self:r.self,joined:r.joined,guest:!!r.guestActor,stamp:r.stamp||""
  }))};
  const target=entries.get(body.target), role=body.role;
  if (!target) reject(404,"找不到這位旅伴");
  if (!assignableRoles(acc.role,target.role,target.self).includes(role)) reject(403,"你無法變更這位旅伴的權限");
  if (body.from!==target.role || body.stamp!==(target.stamp||"")) reject(409,"這位旅伴的權限已更新，請重新選擇");
  if (role===target.role) return {ok:true};
  if (target.guestActor && !doc.members.some(m=>m.id===target.id)) {
    const name=typeof body.name==="string" && body.name.trim() || target.name;
    doc.members.push({id:target.id,name,color:doc.members.length%8}); checkDoc(doc);
  }

  // A stamp identifies one successful change. Every dependent statement in the D1
  // transaction is conditional on that stamp, including binding a legacy guest.
  const stamp=uid(), allow=`EXISTS (SELECT 1 FROM member_access WHERE trip=? AND member=? AND stamp=?)`;
  const tag=[id,target.id,stamp];
  const grant=db.prepare(`INSERT INTO member_access(trip,member,role,stamp)
    SELECT ?,?,?,? FROM trips t JOIN ${tripAccess} mgr ON mgr.trip=t.id
    WHERE t.id=? AND t.rev=? AND mgr.actor=? AND mgr.role=? AND mgr.member IS NOT ?
      AND COALESCE((SELECT stamp FROM member_access WHERE trip=t.id AND member=?),'')=?
      AND NOT EXISTS (SELECT 1 FROM ${tripAccess} m WHERE m.trip=t.id AND m.member=? AND
        (m.role='owner' OR (mgr.role='editor' AND m.role='editor')))
      AND (mgr.role='owner' OR EXISTS (SELECT 1 FROM member_access WHERE trip=t.id AND member=? AND role IN ('viewer','participant'))
        OR NOT EXISTS (SELECT 1 FROM invites WHERE trip=t.id AND member=? AND role='editor' AND expires>?))
      AND (? IS NULL OR EXISTS (SELECT 1 FROM membership WHERE trip=t.id AND actor=? AND member IS NULL AND role='viewer'))
    ON CONFLICT(trip,member) DO UPDATE SET role=excluded.role,stamp=excluded.stamp`)
    .bind(id,target.id,role,stamp,id,rev,actor,acc.role,target.id,target.id,body.stamp,target.id,
          target.id,target.id,Date.now(),target.guestActor||null,target.guestActor||null);
  const statements=[
    grant,
    db.prepare(`UPDATE membership SET role=?,member=? WHERE trip=? AND role!='owner'
      AND (member=? OR (member IS NULL AND actor=?)) AND ${allow}`)
      .bind(role,target.id,id,target.id,target.guestActor||null,...tag),
    db.prepare(`UPDATE trips SET doc=?,rev=rev+1 WHERE id=? AND ${allow}`).bind(JSON.stringify(doc),id,...tag)
  ];
  if (role==="viewer")
    statements.push(db.prepare(`DELETE FROM trackers WHERE trip=? AND member=? AND ${allow}`).bind(id,target.id,...tag));
  const [result]=await db.batch(statements);
  if (!result.meta.changes) reject(409,"旅伴資料已更新，請重新選擇權限");
  return {ok:true};
}
