import {tripAccess} from "./trip-management.js";
const writable = `SELECT m.member FROM ${tripAccess} m JOIN trips t ON t.id=m.trip
  WHERE m.trip=? AND m.actor=? AND m.role IN ('owner','editor','participant') AND m.member IS NOT NULL
  AND EXISTS (SELECT 1 FROM json_each(t.doc,'$.favorites') f WHERE json_extract(f.value,'$.id')=?)`;

export async function readVotes(db, id, member) {
  const {results} = await db.prepare(`SELECT favorite, COUNT(*) AS count, MAX(member IS ?) AS mine
    FROM favorite_votes WHERE trip=? GROUP BY favorite ORDER BY favorite`).bind(member,id).all();
  return Object.fromEntries(results.map(row => [row.favorite, {count:row.count, mine:!!row.mine}]));
}

export async function setVote(db, id, actor, body, reject) {
  const {favorite, voted} = body;
  if (typeof favorite !== "string" || !favorite.length || favorite.length > 100 || typeof voted !== "boolean")
    reject(400, "投票資料無效");
  const args = [id, actor, favorite];
  const query = voted
    ? `INSERT OR IGNORE INTO favorite_votes(trip,favorite,member) SELECT ?,?,allowed.member FROM (${writable}) allowed`
    : `DELETE FROM favorite_votes WHERE trip=? AND favorite=? AND member IN (${writable})`;
  await db.prepare(query).bind(id, favorite, ...args).run();
  const holder = await db.prepare(writable).bind(...args).first();
  if (!holder) reject(403,"目前無法為這個景點投票，請重新整理推薦清單");
  const row = await db.prepare(`SELECT COUNT(*) AS count, MAX(member=?) AS mine
    FROM favorite_votes WHERE trip=? AND favorite=?`).bind(holder.member,id,favorite).first();
  return {count:row.count, mine:!!row.mine};
}

// Run alongside a successful document update. Inspect the stored document so a failed
// revision check can never remove votes belonging to a different version.
export function cleanRemoved(db,id,ops) {
  const removed = key => ops.some(o => o.k===key && !o.field && o.to===null);
  const keep = (field,path) => `EXISTS (SELECT 1 FROM trips t, json_each(t.doc,'$.${path}') j
    WHERE t.id=? AND json_extract(j.value,'$.id')=${field})`;
  const result=[];
  if (removed("favorites"))
    result.push(db.prepare("DELETE FROM favorite_votes WHERE trip=? AND NOT "+keep("favorite_votes.favorite","favorites")).bind(id,id));
  if (removed("members")) {
    for (const table of ["favorite_votes","member_access"])
      result.push(db.prepare("DELETE FROM "+table+" WHERE trip=? AND NOT "+keep(table+".member","members")).bind(id,id));
  }
  return result;
}
