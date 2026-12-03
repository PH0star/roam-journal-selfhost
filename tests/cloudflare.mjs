import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { createServer } from "node:net";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { ownerApproval } from "../public/owner-approval.js";
import { blankPlace, newDoc } from "../public/js/model.js";
import { encodeVoice } from "../public/js/voice.js";
import { createReadStream, createWriteStream } from "node:fs";
import { exportBackup, importBackup } from "../server/backup.mjs";
import { verifiedGzip } from "../server/backup-crypto.mjs";
import { copyFile } from "node:fs/promises";
import { openDatabase, voiceStore } from "../server/storage.mjs";

const runFile = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));
const cli = join(root, "node_modules", "wrangler", "bin", "wrangler.js");
const env = { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false", NO_COLOR: "1" };
const token = () => randomBytes(32).toString("hex");
const command = (args) => runFile(process.execPath, args, { cwd: root, env, maxBuffer: 6 * 1024 * 1024 });
async function site(dir, name) {
  const folder = join(dir, name);
  await mkdir(folder);
  const cfg = JSON.parse(await readFile(join(root, "wrangler.json")));
  cfg.main = resolve(root, cfg.main);
  cfg.assets.directory = resolve(root, cfg.assets.directory);
  cfg.d1_databases[0].migrations_dir = resolve(root, "drizzle");
  cfg.name = "roam-" + name;
  cfg.d1_databases[0].database_id = randomUUID();
  cfg.r2_buckets[0].bucket_name = cfg.name + "-voice";
  const path = join(folder, "wrangler.json");
  await writeFile(path, JSON.stringify(cfg));
  const wrangler = (...args) => command([cli, ...args, "--config", path, "--local"]);
  const migrate = () => wrangler("d1", "migrations", "apply", "DB");
  const sql = (query) =>
    wrangler("d1", "execute", "DB", "--command", query, "--json").then(
      ({ stdout }) => JSON.parse(stdout)[0].results
    );
  const archive = (operation, file) =>
    command([join(root, "cloudflare", "backup.mjs"), operation, file, "--local", "--config", path]);
  await migrate();
  return { wrangler, migrate, sql, archive, bucket: cfg.r2_buckets[0].bucket_name, path };
}
async function open(t, config) {
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port;
  await new Promise((done) => listener.close(done));
  const child = spawn(
    process.execPath,
    [
      cli,
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--inspector-port",
      "0",
      "--config",
      config
    ],
    { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" }
  );
  const done = once(child, "exit");
  let log = "";
  child.stdout.on("data", (chunk) => {
    log = (log + chunk).slice(-10000);
  });
  child.stderr.on("data", (chunk) => {
    log = (log + chunk).slice(-10000);
  });
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) {
      if (process.platform === "win32") child.kill();
      else process.kill(-child.pid, "SIGTERM");
    }
    await done;
  }
  t.after(stop);
  const url = "http://127.0.0.1:" + port;
  for (let i = 0; i < 200; i++) {
    try {
      if ((await fetch(url + "/health", { signal: AbortSignal.timeout(300) })).ok) return { url, stop };
    } catch {}
    if (child.exitCode !== null) break;
    await delay(100);
  }
  throw Error("Worker failed to start: " + log);
}
function client(url, id = token()) {
  let cookie = "";
  const call = async (action, body = {}, expected = 200, headers = {}) => {
    const r = await fetch(url + "/api/" + action, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: url,
        cookie,
        "x-journal-device": id,
        ...headers
      },
      body: JSON.stringify(body)
    });
    const contents = r.headers.get("content-type")?.startsWith("audio/")
      ? Buffer.from(await r.arrayBuffer())
      : await r.json();
    assert.equal(r.status, expected, action + " " + (contents?.error || ""));
    if (r.headers.has("set-cookie")) cookie = r.headers.get("set-cookie").split(";")[0];
    return contents;
  };
  return call;
}
async function authorize(station, mode) {
  const proof = await ownerApproval(mode);
  await station.sql(proof.sql);
  return proof.code;
}

test(
  "Workers, D1 and private R2: two independent installations and a verified whole-site restore",
  { timeout: 360000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "roam-cf-test-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    env.ROAM_BACKUP_PASSPHRASE_FILE = join(dir, "archive-passphrase.txt");
    await writeFile(env.ROAM_BACKUP_PASSPHRASE_FILE, token(), {mode:0o600});
    process.env.ROAM_BACKUP_PASSPHRASE_FILE = env.ROAM_BACKUP_PASSPHRASE_FILE;
    t.after(() => { delete process.env.ROAM_BACKUP_PASSPHRASE_FILE; });
    const a = await site(dir, "first"),
      b = await site(dir, "second");
    assert.equal((await a.sql("SELECT COUNT(*) AS n FROM d1_migrations"))[0].n, 8);
    await a.migrate();
    assert.equal((await a.sql("SELECT COUNT(*) AS n FROM d1_migrations"))[0].n, 8);
    const first = await open(t, a.path),
      second = await open(t, b.path);
    const owner = client(first.url),
      guest = client(first.url),
      viewer = client(first.url),
      outsider = client(second.url);
    for (const page of ["/", "/offline.html", "/account", "/sw.js", "/manifest.webmanifest"]) {
      const response = await fetch(first.url + page, { redirect: "manual" });
      assert.equal(response.status, 200, page);
    }
    for (const path of ["/wrangler.json", "/cloudflare/backup.mjs", "/voice/", "/.dev.vars"])
      assert.equal((await fetch(first.url + path)).status, 404, path);
    const status = await owner("auth/status");
    assert.equal(status.setup, true);
    assert.equal(status.setupProvider, "cloudflare");
    assert.deepEqual((await owner("list")).trips, []);
    const credentials = { username: "test-owner", password: token() };
    await owner("auth/setup", { ...credentials, code: token() }, 403);
    const code = await authorize(a, "setup");
    await outsider("auth/setup", { ...credentials, code }, 403);
    await owner("auth/status", {}, 403, { origin: "https://elsewhere.invalid" });
    const claim = () =>
      fetch(first.url + "/api/auth/setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...credentials, code })
      });
    const claims = await Promise.all([claim(), claim()]);
    assert.equal(
      claims.filter((r) => r.status === 200).length,
      1,
      "setup wins once: " + claims.map((i) => i.status)
    );
    await owner("auth/login", credentials);
    assert.equal((await owner("list")).session.isAdmin, true);
    const id = randomUUID(),
      doc = newDoc("雲端驗收", "2031-04-16", 2, "測試地區", "站主");
    const note = "集合地點'🌏;\n".repeat(170);
    doc.favorites = Array.from({ length: 300 }, (_, i) => ({
      ...blankPlace(),
      id: randomUUID(),
      name: "景點 " + i,
      note
    }));
    doc.expenses = [
      {
        id: randomUUID(),
        title: "車資",
        amount: 320,
        category: "fare",
        payer: doc.members[0].id,
        who: [doc.members[0].id],
        date: doc.start
      }
    ];
    assert.ok(Buffer.byteLength(JSON.stringify(doc)) > 1024 * 1024);
    await owner("create", { id, doc });
    const invite = await owner("invite", { id, role: "participant" }),
      readOnly = await owner("invite", { id });
    assert.equal((await owner("invitation", {token: readOnly.token})).role, "viewer");
    await outsider("invitation", { token: invite.token }, 404);
    await outsider("get", { id }, 403);
    await guest("join", { token: invite.token, name: "旅伴" });
    await viewer("join", { token: readOnly.token });
    await viewer("post", { id, kind: "text", requestId: randomUUID(), text: "測試" }, 403);
    const native = await guest("geo-start", {id,kind:"native"});
    const track = () => fetch(first.url + "/api/tracker", {method:"POST",
      headers:{authorization:"Basic " + Buffer.from("roam:" + native.token).toString("base64")},
      body:JSON.stringify({_type:"location",lat:23,lon:120,tst:Math.floor(Date.now()/1000),acc:5})});
    assert.equal((await track()).status,200);
    assert.ok((await owner("locations",{id})).items.length);
    await guest("geo-stop",{id,kind:"native"});
    assert.equal((await track()).status,403);
    const account = { username: "test-member", password: token() };
    const registered = client(first.url);
    await registered("auth/register", { ...account, invite: invite.token });
    await registered("join", { token: invite.token, name: "同行者" });
    await guest("post", { id, kind: "text", requestId: randomUUID(), text: "集合確認" });
    const wav = Buffer.from(await encodeVoice([new Float32Array(1800).fill(0.22)], 16000).arrayBuffer());
    const voice = await guest("post", {
      id,
      kind: "voice",
      requestId: randomUUID(),
      audio: wav.toString("base64")
    });
    assert.deepEqual(await owner("voice", { id, seq: voice.seq }), wav);
    await guest("trip-lock", { id, locked: true }, 403);
    await owner("trip-lock", { id, locked: true });
    const previous = credentials.password;
    credentials.password = token();
    await owner("auth/recover", { code: await authorize(a, "recover"), password: credentials.password });
    await client(first.url)("auth/login", { ...credentials, password: previous }, 401);
    await owner("auth/login", credentials);
    assert.equal((await claim()).status, 403);

    const archive = join(dir, "site.roam.enc");
    await a.archive("backup", archive);
    await assert.rejects(a.archive("backup", archive));
    await assert.rejects(a.archive("restore", archive));
    const corrupt = join(dir, "broken.roam.enc");
    await writeFile(corrupt, (await readFile(archive)).subarray(0, 25));
    await assert.rejects(b.archive("restore", corrupt));
    const savedKey = env.ROAM_BACKUP_PASSPHRASE_FILE;
    env.ROAM_BACKUP_PASSPHRASE_FILE = join(dir,"wrong-passphrase.txt");
    await writeFile(env.ROAM_BACKUP_PASSPHRASE_FILE, token(), {mode:0o600});
    try { await assert.rejects(b.archive("restore", archive), /加密備份驗證失敗/); }
    finally { env.ROAM_BACKUP_PASSPHRASE_FILE = savedKey; }
    assert.deepEqual((await outsider("list")).trips, []);
    // Open the Cloudflare archive with the same management functions shipped in Docker.
    const dockerRoot = join(dir, "docker");
    await importBackup(dockerRoot, createReadStream(archive));
    const local = openDatabase(dockerRoot);
    const key = local.prepare("SELECT audio_key FROM trip_posts WHERE kind='voice'").get().audio_key;
    assert.deepEqual(
      JSON.parse(local.prepare("SELECT doc FROM trips WHERE id=?").get(id).doc).expenses,
      doc.expenses
    );
    assert.deepEqual((await voiceStore(dockerRoot).get(key)).body, wav);
    assert.equal(local.prepare("SELECT COUNT(*) AS n FROM local_sessions").get().n, 0);
    local.close();
    const fromDocker = join(dir, "docker.roam.enc");
    await exportBackup(dockerRoot, createWriteStream(fromDocker));
    await b.archive("restore", fromDocker);
    const legacy = await site(dir, "legacy");
    const stage = await mkdtemp(join(dir, "old-format-"));
    const oldArchive = join(stage,"legacy.roam.gz");
    await copyFile(await verifiedGzip(createReadStream(archive),stage),oldArchive);
    await legacy.archive("restore",oldArchive);
    assert.equal((await legacy.sql("SELECT COUNT(*) AS n FROM trip_posts WHERE kind='voice'"))[0].n,1);
    assert.equal((await b.sql("SELECT COUNT(*) AS n FROM local_sessions"))[0].n, 0);
    await assert.rejects(b.archive("restore", archive));
    const restored = client(second.url);
    assert.equal((await restored("auth/status")).setup, false);
    await restored("auth/login", credentials);
    assert.equal((await restored("get", { id, withVotes: true })).locked, true);
    const recovered = (await restored("get", { id })).doc;
    assert.deepEqual(recovered.favorites, doc.favorites);
    assert.deepEqual(recovered.expenses, doc.expenses);
    assert.deepEqual(await restored("voice", { id, seq: voice.seq }), wav);
    const afterMember = client(second.url);
    await afterMember("auth/login", account);
    assert.equal((await afterMember("get", { id })).role, "participant");
    const feed = await restored("feed", { id });
    assert.ok(feed.items.some((item) => item.detail.text === "集合確認"));
    assert.equal((await b.sql("SELECT COUNT(*) AS n FROM owner_setup"))[0].n, 0);
    const prefix = (await b.sql("SELECT prefix FROM cloud_media WHERE slot=1"))[0].prefix;
    assert.match(prefix, /^restored\/[0-9a-f]{64}\/$/);
    await b.wrangler("r2", "object", "delete", b.bucket + "/" + prefix + key);
    const missing = join(dir, "missing.roam.enc");
    await assert.rejects(b.archive("backup", missing));
    await assert.rejects(readFile(missing));
    assert.deepEqual(await owner("voice", { id, seq: voice.seq }), wav);
  }
);
