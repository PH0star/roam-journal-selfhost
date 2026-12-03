import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { Buffer } from "node:buffer";

const derive = promisify(scrypt);
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const sessionAge = 30 * 86400;
const random = () => randomBytes(32).toString("hex");
const digest = (value) => createHash("sha256").update(value).digest("hex");
const tokenPattern = /^[a-f0-9]{64}$/;
const fail = (status, message) => {
  throw Object.assign(Error(message), { status });
};
const ownerSql = "SELECT actor FROM system_admin WHERE slot=1";
const codeSql = "SELECT 1 FROM owner_setup WHERE slot=1 AND digest=? AND expires>?";
const inviteSql = "SELECT 1 FROM invites i JOIN trips t ON t.id=i.trip WHERE i.token=? AND i.expires>?";
const rejectProof = (action) =>
  fail(
    403,
    action === "register" ? "請從有效的旅伴邀請開啟註冊。" : "設定碼無效或已逾時，請在本站重新取得授權。"
  );
let pending = 0;

function cookieName(secure) {
  return secure ? "__Host-roam_session" : "roam_session";
}
function cookieValue(header, secure) {
  const key = cookieName(secure) + "=";
  return (header || "")
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(key))
    ?.slice(key.length);
}
function sessionCookie(token, secure) {
  return (
    cookieName(secure) +
    "=" +
    token +
    "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
    (token ? sessionAge : 0) +
    (secure ? "; Secure" : "")
  );
}
export async function accountFor(db, cookie, secure) {
  const token = cookieValue(cookie, secure);
  if (!tokenPattern.test(token || "")) return null;
  return db
    .prepare(
      "SELECT u.actor,u.username FROM local_sessions s JOIN local_users u ON u.actor=s.actor WHERE s.digest=? AND s.expires>?"
    )
    .bind(digest(token), Date.now())
    .first();
}

function usernameOf(input) {
  const name = typeof input === "string" ? input.trim().normalize("NFKC").toLowerCase() : "";
  if (!/^[\p{L}\p{N}_.-]{3,40}$/u.test(name)) fail(400, "帳號需為 3 至 40 個中英文字、數字或 . _ -。");
  return name;
}
async function allowAttempt(db, key) {
  const now = Date.now();
  const [, result] = await db.batch([
    db.prepare("DELETE FROM auth_attempts WHERE expires<=?").bind(now),
    db
      .prepare(
        "INSERT INTO auth_attempts(peer,attempts,expires) VALUES(?,1,?) ON CONFLICT(peer) DO UPDATE SET attempts=attempts+1 WHERE attempts<18"
      )
      .bind(key, now + 600000)
  ]);
  if (!result.meta.changes) fail(429, "嘗試次數較多，請稍後再試。");
}

export async function authAction(db, action, body, { cookie, secure, peer }) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  if (action === "status") {
    const [owner, current] = await Promise.all([q(ownerSql).first(), accountFor(db, cookie, secure)]);
    return { data: { setup: !owner, username: current?.username || null, isAdmin: !!current && current.actor === owner?.actor } };
  }
  const previous = cookieValue(cookie, secure);
  if (action === "logout") {
    if (previous) await q("DELETE FROM local_sessions WHERE digest=?", digest(previous)).run();
    return { data: { ok: true }, cookie: sessionCookie("", secure) };
  }
  if (!["login", "setup", "register", "recover"].includes(action)) fail(404, "找不到帳號操作。");
  if (pending >= 3) fail(429, "登入服務忙碌，請稍後再試。");
  pending++;
  try {
    const peerKey = digest("login:" + peer);
    await allowAttempt(db, peerKey);
    const username = action === "recover" ? null : usernameOf(body.username);
    if (typeof body.password !== "string" || body.password.length < 12 || body.password.length > 256)
      fail(400, "密碼長度需為 12 至 256 個字元。");
    const writes = [];
    let actor, hash;
    if (action === "login") {
      const row = await q("SELECT * FROM local_users WHERE username=?", username).first();
      const calculated = await derive(
        body.password,
        row?.password_salt || "unregistered-local-user",
        64,
        options
      );
      if (!row || !timingSafeEqual(calculated, Buffer.from(row.password_hash, "hex")))
        fail(401, "帳號或密碼不符。");
      actor = row.actor;
      hash = row.password_hash;
    } else {
      const register = action === "register";
      const proof = register ? body.invite : body.code;
      if (!tokenPattern.test(proof || "")) rejectProof(action);
      const proofHash = digest(register ? proof : action + ":" + proof);
      const proofSql = register ? inviteSql : codeSql;
      if (!(await q(proofSql, proofHash, Date.now()).first())) rejectProof(action);
      const salt = random();
      hash = (await derive(body.password, salt, 64, options)).toString("hex");
      const guard = "EXISTS (" + proofSql + ")";
      const now = Date.now();
      if (action === "recover") {
        const owner = await q(ownerSql).first();
        if (!owner) fail(409, "本站尚未設定。");
        actor = owner.actor;
        writes.push(
          q(
            "UPDATE local_users SET password_salt=?,password_hash=? WHERE actor=? AND actor=(" +
              ownerSql +
              ") AND " +
              guard,
            salt,
            hash,
            actor,
            proofHash,
            now
          )
        );
        writes.push(
          q(
            "DELETE FROM local_sessions WHERE actor=? AND EXISTS (SELECT 1 FROM local_users WHERE actor=? AND password_hash=?)",
            actor,
            actor,
            hash
          )
        );
      } else {
        actor = random();
        const ownerGuard = register ? "" : " AND NOT EXISTS (" + ownerSql + ")";
        writes.push(
          q(
            "INSERT OR IGNORE INTO local_users(actor,username,password_salt,password_hash) SELECT ?,?,?,? WHERE " +
              guard +
              ownerGuard,
            actor,
            username,
            salt,
            hash,
            proofHash,
            now
          )
        );
        if (!register)
          writes.push(
            q("INSERT INTO system_admin(slot,actor) SELECT 1,actor FROM local_users WHERE actor=?", actor)
          );
      }
      if (!register)
        writes.push(
          q(
            "DELETE FROM owner_setup WHERE digest=? AND EXISTS (SELECT 1 FROM local_users WHERE actor=? AND password_hash=?)",
            proofHash,
            actor,
            hash
          )
        );
    }
    const token = random(),
      now = Date.now();
    writes.push(q("DELETE FROM local_sessions WHERE expires<=?", now));
    writes.push(
      q(
        "INSERT INTO local_sessions(digest,actor,expires) SELECT ?,actor,? FROM local_users WHERE actor=? AND password_hash=?",
        digest(token),
        now + sessionAge * 1000,
        actor,
        hash
      )
    );
    const sessionIndex = writes.length - 1;
    // Only a successful exchange may replace an existing session or reset the attempt counter.
    if (previous)
      writes.push(
        q(
          "DELETE FROM local_sessions WHERE digest=? AND EXISTS (SELECT 1 FROM local_sessions WHERE digest=?)",
          digest(previous),
          digest(token)
        )
      );
    if (action !== "register")
      writes.push(
        q(
          "DELETE FROM auth_attempts WHERE peer=? AND EXISTS (SELECT 1 FROM local_sessions WHERE digest=?)",
          peerKey,
          digest(token)
        )
      );
    const results = await db.batch(writes);
    if (!results[sessionIndex].meta.changes) {
      if (action === "login") fail(401, "請重新登入。");
      if (action === "recover") rejectProof(action);
      fail(409, "授權狀態已變更或帳號名稱已使用，請重新確認。");
    }
    return { data: { ok: true }, cookie: sessionCookie(token, secure) };
  } finally {
    pending--;
  }
}
