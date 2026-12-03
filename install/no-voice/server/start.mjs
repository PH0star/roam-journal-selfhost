import http from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handleJournal } from "../lib/journal-api.js";
import { accountFor, authAction } from "../lib/accounts.js";
import { dataRoot, journalDatabase, lockInstance, openDatabase, voiceStore } from "./storage.mjs";

process.umask(0o077);
const port = Number(process.env.PORT || 8080);
const origin = new URL(process.env.PUBLIC_ORIGIN || "http://localhost:" + port);
const local = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
const secure = origin.protocol === "https:";
if ((!secure && !(local && origin.protocol === "http:")) || origin.href !== origin.origin + "/" || origin.username || origin.password) {
  throw Error("PUBLIC_ORIGIN 請填寫本站根網址，正式站請使用 HTTPS。");
}
const root = dataRoot();
const lock = lockInstance(root);
const sql = openDatabase(root, {migrate: true});
const db = journalDatabase(sql);
const voices = voiceStore(root);
const folder = fileURLToPath(new URL("../public/", import.meta.url));
const assets = new Map();
async function collect(dir, prefix) {
  for (const entry of await readdir(dir, {withFileTypes: true})) {
    const name = join(dir, entry.name);
    if (entry.isDirectory()) await collect(name, prefix + entry.name + "/");
    if (entry.isFile()) assets.set(prefix + entry.name, name);
  }
}
await collect(folder, "/");
assets.set("/", assets.get("/offline.html"));
assets.set("/account", assets.get("/account.html"));
const mime = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml"};
const fail = (status, message) => { throw Object.assign(Error(message), {status}); };
async function requestBody(req, max) {
  if (Number(req.headers["content-length"]) > max) fail(413, "資料太大。");
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > max) fail(413, "資料太大。");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function sendJson(res, status, data) {
  res.writeHead(status, {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"});
  res.end(JSON.stringify(data));
}
const server = http.createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  try {
    if (req.headers.host !== origin.host) fail(421, "請透過本站設定的網址開啟。");
    const url = new URL(req.url, origin);
    if (url.origin !== origin.origin) fail(400, "網址無效。");
    if (url.pathname === "/health" && req.method === "GET") return sendJson(res, 200, {ok: true});
    if (!url.pathname.startsWith("/api/")) {
      if (req.method !== "GET" && req.method !== "HEAD") fail(405, "不支援的請求。");
      const file = assets.get(url.pathname);
      if (!file) fail(404, "找不到頁面。");
      const data = await readFile(file);
      res.writeHead(200, {"Content-Type": mime[extname(file)] || "application/octet-stream", "Content-Length": data.length,
        "Cache-Control": "no-cache", "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'"} );
      return res.end(req.method === "HEAD" ? undefined : data);
    }
    if (req.method !== "POST") fail(405, "請使用 POST。");
    const from = req.headers.origin;
    if ((from && from !== origin.origin) || req.headers["sec-fetch-site"] === "cross-site") fail(403, "請從本站開啟。");
    const isAuth = url.pathname.startsWith("/api/auth/");
    const type = (req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    const tracker = url.pathname === "/api/tracker" || url.pathname.startsWith("/api/tracker/");
    if (type !== "application/json" && !tracker) fail(415, "請使用 JSON。");
    const buffer = await requestBody(req, isAuth ? 8192 : 1700000);
    if (isAuth) {
      let body;
      try { body = JSON.parse(buffer.toString() || "{}"); } catch { fail(400, "資料格式錯誤。"); }
      if (!body || typeof body !== "object" || Array.isArray(body)) fail(400, "資料格式錯誤。");
      const result = await authAction(db, url.pathname.slice("/api/auth/".length), body,
        {cookie: req.headers.cookie, secure, peer: req.socket.remoteAddress || "local"});
      if (result.cookie) res.setHeader("Set-Cookie", result.cookie);
      return sendJson(res, 200, result.data);
    }
    const headers = new Headers({"Content-Type": "application/json", "X-Journal-Device": req.headers["x-journal-device"] || ""});
    if (url.pathname === "/api/tracker" && req.headers.authorization) headers.set("Authorization", req.headers.authorization);
    const actor = (await accountFor(db, req.headers.cookie, secure))?.actor || null;
    const response = await handleJournal(new Request(url, {method: "POST", headers, body: buffer}), db, voices, actor);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    if (!error.status) console.error("旅途手帳請求未完成", error.code || error.name);
    if (!res.headersSent) sendJson(res, error.status || 500, {error: error.status ? error.message : "服務暫時無法完成操作。"});
    else res.end();
  }
});
server.requestTimeout = 30000;
server.headersTimeout = 15000;
server.listen(port, process.env.BIND_ADDRESS || "127.0.0.1", () => console.log("旅途手帳已就緒 " + origin.origin));
let closing = false;
function stop() {
  if (closing) return;
  closing = true;
  server.close(() => { sql.close(); lock.close(); });
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
