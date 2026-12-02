import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { digest, transaction } from "./storage.mjs";

const derive = promisify(scrypt);
const options = {N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024};
const sessionAge = 30 * 86400;
const random = () => randomBytes(32).toString("hex");
const tokenPattern = /^[a-f0-9]{64}$/;
const fail = (status, message) => { throw Object.assign(Error(message), {status}); };
const owner = sql => sql.prepare("SELECT actor FROM system_admin WHERE slot=1").get();
const limits = new Map();
let pending = 0;

export function issueOwnerCode(sql, recovery = false) {
  const code = random();
  transaction(sql, () => {
    if (Boolean(owner(sql)) !== recovery) throw Error(recovery ? "請先完成站主設定。" : "這個站已完成站主設定。");
    sql.prepare("INSERT OR REPLACE INTO owner_setup VALUES(1,?,?)")
      .run(digest((recovery ? "recover:" : "setup:") + code), Date.now() + 15 * 60000);
  });
  return code;
}

function cookieName(secure) { return secure ? "__Host-roam_session" : "roam_session"; }
function cookieValue(header, secure) {
  const key = cookieName(secure) + "=";
  return (header || "").split(";").map(s => s.trim()).find(s => s.startsWith(key))?.slice(key.length);
}
export function accountFor(sql, cookie, secure) {
  const token = cookieValue(cookie, secure);
  if (!tokenPattern.test(token || "")) return null;
  return sql.prepare("SELECT u.actor,u.username FROM local_sessions s JOIN local_users u ON u.actor=s.actor WHERE s.digest=? AND s.expires>?")
    .get(digest(token), Date.now()) || null;
}
function sessionCookie(token, secure) {
  return cookieName(secure) + "=" + token + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
    (token ? sessionAge : 0) + (secure ? "; Secure" : "");
}
function allowAttempt(peer) {
  const now = Date.now();
  const previous = limits.get(peer);
  if (previous?.until > now && previous.count >= 18) fail(429, "嘗試次數較多，請稍後再試。");
  if (pending >= 3) fail(429, "登入服務忙碌，請稍後再試。");
  if (limits.size >= 4096) {
    for (const [key, value] of limits) if (value.until <= now) limits.delete(key);
    if (limits.size >= 4096 && !previous) fail(429, "登入服務忙碌，請稍後再試。");
  }
  limits.set(peer, previous?.until > now ? {...previous, count: previous.count + 1} : {until: now + 10 * 60000, count: 1});
}
function credentials(body) {
  const username = typeof body.username === "string" ? body.username.trim().normalize("NFKC").toLowerCase() : "";
  if (!/^[\p{L}\p{N}_.-]{3,40}$/u.test(username)) fail(400, "帳號需為 3 至 40 個中英文字、數字或 . _ -。");
  return username;
}
function checkPassword(password) {
  if (typeof password !== "string" || password.length < 12 || password.length > 256) fail(400, "密碼長度需為 12 至 256 個字元。");
}
function checkCode(sql, mode, code) {
  const row = sql.prepare("SELECT digest,expires FROM owner_setup WHERE slot=1").get();
  if (!tokenPattern.test(code || "") || !row || row.expires <= Date.now() || row.digest !== digest(mode + ":" + code)) {
    fail(403, "設定碼無效或已逾時，請在伺服器取得新碼。");
  }
}
function checkInvite(sql, token) {
  if (!tokenPattern.test(token || "") || !sql.prepare(
    "SELECT 1 FROM invites i JOIN trips t ON t.id=i.trip WHERE i.token=? AND i.expires>?"
  ).get(digest(token), Date.now())) fail(403, "請從有效的旅伴邀請開啟註冊。");
}

export async function authAction(sql, action, body, {cookie, secure, peer}) {
  const current = accountFor(sql, cookie, secure);
  if (action === "status") return {data: {setup: !owner(sql), username: current?.username || null}};
  if (action === "logout") {
    const token = cookieValue(cookie, secure);
    if (token) sql.prepare("DELETE FROM local_sessions WHERE digest=?").run(digest(token));
    return {data: {ok: true}, cookie: sessionCookie("", secure)};
  }
  if (!["login", "setup", "register", "recover"].includes(action)) fail(404, "找不到帳號操作。");
  allowAttempt(peer);
  pending++;
  try {
    const username = action === "recover" ? null : credentials(body);
    checkPassword(body.password);
    let actor;
    if (action === "login") {
      const row = sql.prepare("SELECT * FROM local_users WHERE username=?").get(username);
      const calculated = await derive(body.password, row?.password_salt || "unregistered-local-user", 64, options);
      if (!row || !timingSafeEqual(calculated, Buffer.from(row.password_hash, "hex"))) fail(401, "帳號或密碼不符。");
      // A password reset during key derivation must also invalidate this attempt.
      if (!sql.prepare("SELECT 1 FROM local_users WHERE actor=? AND password_hash=?").get(row.actor, row.password_hash)) fail(401, "請重新登入。");
      actor = row.actor;
    } else {
      if (action === "register") checkInvite(sql, body.invite);
      else checkCode(sql, action, body.code);
      const salt = random();
      const hash = (await derive(body.password, salt, 64, options)).toString("hex");
      actor = transaction(sql, () => {
        if (action === "register") checkInvite(sql, body.invite);
        else checkCode(sql, action, body.code);
        const admin = owner(sql);
        if (action === "recover") {
          if (!admin) fail(409, "本站尚未設定。");
          sql.prepare("UPDATE local_users SET password_salt=?,password_hash=? WHERE actor=?").run(salt, hash, admin.actor);
          sql.prepare("DELETE FROM local_sessions WHERE actor=?").run(admin.actor);
          sql.prepare("DELETE FROM owner_setup").run();
          return admin.actor;
        }
        if (action === "setup" && admin) fail(409, "本站已完成站主設定。");
        if (sql.prepare("SELECT 1 FROM local_users WHERE username=?").get(username)) fail(409, "這個帳號名稱已使用。");
        const newActor = random();
        sql.prepare("INSERT INTO local_users VALUES(?,?,?,?)").run(newActor, username, salt, hash);
        if (action === "setup") {
          sql.prepare("INSERT INTO system_admin(slot,actor) VALUES(1,?)").run(newActor);
          sql.prepare("DELETE FROM owner_setup").run();
        }
        return newActor;
      });
    }
    const token = random();
    transaction(sql, () => {
      sql.prepare("DELETE FROM local_sessions WHERE expires<=?").run(Date.now());
      const previous = cookieValue(cookie, secure);
      if (previous) sql.prepare("DELETE FROM local_sessions WHERE digest=?").run(digest(previous));
      sql.prepare("INSERT INTO local_sessions VALUES(?,?,?)").run(digest(token), actor, Date.now() + sessionAge * 1000);
    });
    if (action !== "register") limits.delete(peer);
    return {data: {ok: true}, cookie: sessionCookie(token, secure)};
  } finally {
    pending--;
  }
}
