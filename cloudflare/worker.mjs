import { handleJournal } from "../lib/journal-api.js";
import { accountFor, authAction } from "../lib/accounts.js";

function json(data, status = 200, cookie) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  });
  if (cookie) headers.set("Set-Cookie", cookie);
  return Response.json(data, { status, headers });
}
const fail = (status, message) => {
  throw Object.assign(Error(message), { status });
};

async function readBytes(req, limit) {
  if (Number(req.headers.get("content-length")) > limit) fail(413, "資料太大。");
  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      fail(413, "資料太大。");
    }
    chunks.push(value);
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function voiceStore(bucket, db) {
  if (!bucket) return null;
  let selected;
  function prefix() {
    selected ??= db
      .prepare("SELECT prefix FROM cloud_media WHERE slot=1")
      .first()
      .then((row) => row?.prefix || "");
    return selected;
  }
  return {
    async get(key) {
      return bucket.get((await prefix()) + key);
    },
    async put(key, body, options) {
      return bucket.put((await prefix()) + key, body, options);
    },
    async delete(keys) {
      const base = await prefix();
      return bucket.delete(Array.isArray(keys) ? keys.map((key) => base + key) : base + keys);
    }
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url),
      path = url.pathname;
    try {
      if (url.protocol !== "https:" && !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
        if (!["GET", "HEAD"].includes(request.method))
          return json({ error: "請透過本站的 HTTPS 網址連線。" }, 403);
        url.protocol = "https:";
        return Response.redirect(url, 308);
      }
      if (path === "/health") return json({ ok: true });
      if (!path.startsWith("/api/")) {
        if (!["GET", "HEAD"].includes(request.method)) return json({ error: "不支援的請求。" }, 405);
        if (path === "/") url.pathname = "/offline.html";
        if (path === "/account") url.pathname = "/account.html";
        return env.ASSETS.fetch(new Request(url, request));
      }
      if (request.method !== "POST") return json({ error: "請使用 POST。" }, 405);
      const origin = request.headers.get("origin");
      if ((origin && origin !== url.origin) || request.headers.get("sec-fetch-site") === "cross-site")
        return json({ error: "請從本站開啟。" }, 403);
      const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (type !== "application/json" && path !== "/api/tracker" && !path.startsWith("/api/tracker/"))
        return json({ error: "請使用 JSON。" }, 415);
      const isAuth = path.startsWith("/api/auth/");
      const body = await readBytes(request, isAuth ? 8192 : 1700000);
      const secure = url.protocol === "https:";
      const cookie = request.headers.get("cookie");
      // Authorization and journal writes must observe the same current primary.
      const db = env.DB;
      if (isAuth) {
        let input;
        try {
          input = JSON.parse(new TextDecoder().decode(body) || "{}");
        } catch {
          fail(400, "資料格式錯誤。");
        }
        if (!input || typeof input !== "object" || Array.isArray(input)) fail(400, "資料格式錯誤。");
        const action = path.slice("/api/auth/".length);
        const result = await authAction(db, action, input, {
          cookie,
          secure,
          peer: request.headers.get("cf-connecting-ip") || "local"
        });
        if (action === "status") {
          result.data.setupProvider = "cloudflare";
          result.data.voiceEnabled = Boolean(env.VOICE);
        }
        return json(result.data, 200, result.cookie);
      }
      const actor = await accountFor(db, cookie, secure);
      return await handleJournal(
        new Request(url, { method: "POST", headers: request.headers, body }),
        db,
        voiceStore(env.VOICE, db),
        actor?.actor || null
      );
    } catch (error) {
      if (!error.status) console.error("旅途手帳請求未完成", error.name);
      return json({ error: error.status ? error.message : "服務暫時無法完成操作。" }, error.status || 500);
    }
  }
};
