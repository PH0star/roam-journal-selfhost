import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, readdir, writeFile, readFile, mkdir } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { newDoc, patches } from "../public/js/model.js";
import { encodeVoice } from "../public/js/voice.js";

import { verifiedGzip } from "../server/backup-crypto.mjs";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const base = fileURLToPath(new URL("../", import.meta.url));
const device = () => randomBytes(32).toString("hex");
function manage(dir, command, input, extraEnv = {}) {
  return spawnSync(process.execPath, ["server/manage.mjs", command], {
    cwd: base, env: {...process.env, DATA_DIR: dir, ...extraEnv}, input, maxBuffer: 32 * 1024 * 1024
  });
}
async function start(t, dir) {
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const url = "http://127.0.0.1:" + port;
  const child = spawn(process.execPath, ["server/start.mjs"], {cwd: base,
    env: {...process.env, DATA_DIR: dir, PUBLIC_ORIGIN: url, PORT: String(port), BIND_ADDRESS: "127.0.0.1"}, stdio: ["ignore","pipe","pipe"]});
  const done = once(child, "exit");
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await done;
  }
  t.after(stop);
  let output = "";
  for await (const part of child.stdout) {
    output += part;
    if (output.includes("已就緒")) break;
  }
  assert.match(output, /已就緒/);
  return {url, stop};
}
function client(url, id = device()) {
  let cookie = "";
  return async (action, body = {}) => {
    const response = await fetch(url + "/api/" + action, {method:"POST",
      headers:{"Content-Type":"application/json","X-Journal-Device":id, origin:url, cookie}, body:JSON.stringify(body)});
    if (response.headers.has("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
    return {status:response.status, data:response.headers.get("content-type").startsWith("audio/") ?
      Buffer.from(await response.arrayBuffer()) : await response.json()};
  };
}
function ownerCode(dir, cmd = "setup-code") {
  const result = manage(dir, cmd);
  assert.equal(result.status, 0, result.stderr.toString());
  return result.stdout.toString().trim();
}
async function freshDirectory(t) {
  const dir = await mkdtemp(join(tmpdir(), "roam-test-"));
  t.after(() => rm(dir, {recursive:true, force:true}));
  return dir;
}
async function expect(call, action, body = {}, status = 200) {
  const result = await call(action, body);
  assert.equal(result.status, status, action + " " + (result.data?.error || ""));
  return result.data;
}

test("two installations, setup, invitations, role enforcement, recovery and a complete voice backup", async t => {
  const root = await freshDirectory(t);
  const secretFile = join(root, "archive-passphrase.txt");
  await writeFile(secretFile, device() + "\n", {mode:0o600});
  process.env.ROAM_BACKUP_PASSPHRASE_FILE = secretFile;
  t.after(() => { delete process.env.ROAM_BACKUP_PASSPHRASE_FILE; });
  const a = join(root, "a"), b = join(root, "b"), restoredDir = join(root, "restored");
  const first = await start(t, a), second = await start(t, b);
  const owner = client(first.url), guest = client(first.url), otherOwner = client(second.url);
  const pass = randomBytes(20).toString("hex");
  const credentials = {username:"test-owner", password:pass};
  assert.equal((await expect(owner, "auth/status")).setup, true);
  assert.deepEqual((await expect(owner, "list")).trips, []);
  await expect(owner, "auth/setup", {...credentials, code:device()}, 403);
  const code = ownerCode(a);
  const setups = await Promise.all([owner("auth/setup", {...credentials,code}), client(first.url)("auth/setup", {...credentials,code})]);
  assert.equal(setups.filter(r => r.status === 200).length, 1);
  await expect(owner, "auth/login", credentials);
  assert.equal((await expect(owner, "list")).session.isAdmin, true);
  await expect(otherOwner, "auth/setup", {...credentials, code:ownerCode(b)});
  const id = randomUUID();
  const doc = newDoc("測試旅程", "2030-05-10", 2, "測試地區", "團長");
  await expect(owner, "create", {id,doc});
  const invite = await expect(owner, "invite", {id, role:"participant"});
  const viewerInvite = await expect(owner, "invite", {id});
  assert.equal((await expect(owner, "invitation", {token:viewerInvite.token})).role, "viewer");
  const editorInvite = await expect(owner, "invite", {id,role:"editor"});
  assert.equal((await expect(owner,"invitation",{token:editorInvite.token})).role,"editor");
  await expect(otherOwner, "invitation", {token:invite.token}, 404);
  assert.deepEqual((await expect(otherOwner, "list")).trips, []);
  await expect(guest, "get", {id}, 403);
  await expect(guest, "join", {token:invite.token,name:"同行者"});
  const member = await expect(guest, "get", {id});
  assert.equal(member.role, "participant");
  const text = await expect(guest, "post", {id,kind:"text",text:"集合時間已確認",requestId:randomUUID()});
  assert.ok(text.seq);
  const wav = Buffer.from(await encodeVoice([new Float32Array(1600).fill(.15)],16000).arrayBuffer());
  const voice = await expect(guest, "post", {id,kind:"voice",requestId:randomUUID(),audio:wav.toString("base64")});
  assert.deepEqual(await expect(owner, "voice", {id,seq:voice.seq}), wav);
  const viewer = client(first.url);
  await expect(viewer,"join",{token:viewerInvite.token});
  await expect(viewer,"post",{id,kind:"text",text:"測試",requestId:randomUUID()},403);
  const saved = await expect(owner, "get", {id});
  const changed = {...saved.doc, region:"新地區"};
  await expect(owner, "save", {id,ops:patches(saved.doc,changed)});
  const conflict = {...saved.doc,region:"另一地區"};
  await expect(owner, "save", {id,ops:patches(saved.doc,conflict)},409);
  const track = (path, password) => fetch(first.url + path, { method:"POST",
    headers: password ? {authorization:"Basic " + Buffer.from("roam:" + password).toString("base64")} : {},
    body:JSON.stringify({_type:"location",lat:23,lon:120,tst:Math.floor(Date.now()/1000),acc:10}) });
  const native = await expect(guest,"geo-start",{id,kind:"native"});
  assert.equal((await track("/api/tracker")).status,401);
  assert.equal((await track("/api/tracker",native.token)).status,200);
  assert.equal((await expect(guest,"locations",{id})).items.length,1);
  // A 1.1 tracker row used the bare token digest. Its existing link works until reissued or revoked.
  const old = device();
  const fixture = new DatabaseSync(join(a,"journal","roam.sqlite"));
  const hash = value => createHash("sha256").update(value).digest("hex");
  fixture.prepare("UPDATE trackers SET token=? WHERE token=?").run(hash(old), hash("native-basic:" + native.token));
  fixture.close();
  assert.equal((await track("/api/tracker/" + old)).status,200);
  const reissued = await expect(guest,"geo-start",{id,kind:"native"});
  assert.equal((await track("/api/tracker/" + old)).status,403);
  assert.equal((await track("/api/tracker",reissued.token)).status,200);
  const inviteList = await expect(owner, "invites", {id});
  await expect(owner, "revoke", {id,key:inviteList.invites.find(i=>i.role==="participant").key});
  assert.equal((await track("/api/tracker",reissued.token)).status,403);
  await expect(guest, "voice", {id,seq:voice.seq},403);
  const account = {username:"test-companion",password:randomBytes(20).toString("hex")};
  const registered = client(first.url);
  await expect(registered,"auth/register",{...account,invite:viewerInvite.token});
  await expect(registered,"join",{token:viewerInvite.token});
  const newDevice = client(first.url);
  await expect(newDevice,"auth/login",account);
  assert.equal((await expect(newDevice,"get",{id})).role,"viewer");
  const replacement = randomBytes(20).toString("hex");
  await expect(client(first.url), "auth/recover", {code:ownerCode(a,"reset-code"),password:replacement});
  assert.equal((await expect(owner,"list")).session.isAdmin,false);
  await expect(owner,"auth/login",{...credentials,password:replacement});
  assert.notEqual(manage(a,"backup").status,0);
  await first.stop();
  const backup = manage(a,"backup");
  assert.equal(backup.status,0,backup.stderr.toString());
  assert.equal(manage(b,"restore",backup.stdout).status,1);
  assert.equal(backup.stdout.subarray(0,8).toString(), "ROAMENC1");
  const noKey = {ROAM_BACKUP_PASSPHRASE_FILE:"", ROAM_BACKUP_PASSPHRASE:""};
  assert.notEqual(manage(a,"backup",undefined,noKey).status,0);
  assert.notEqual(manage(restoredDir,"restore",backup.stdout,{...noKey,ROAM_BACKUP_PASSPHRASE:device()}).status,0);
  const altered = Buffer.from(backup.stdout);
  altered[altered.length - 1] ^= 1;
  assert.notEqual(manage(restoredDir,"restore",altered).status,0);
  assert.ok(!(await readdir(restoredDir)).includes("journal"));
  const legacyTemp = join(root,"legacy-payload");
  await mkdir(legacyTemp);
  const gzip = await readFile(await verifiedGzip(Readable.from([backup.stdout]),legacyTemp));
  assert.equal(manage(join(root,"legacy"),"restore",gzip,noKey).status,0);
  const invalid = manage(restoredDir,"restore",backup.stdout.subarray(0,20));
  assert.notEqual(invalid.status,0);
  assert.ok(!(await readdir(restoredDir)).includes("journal"));
  const restored = manage(restoredDir,"restore",backup.stdout);
  assert.equal(restored.status,0,restored.stderr.toString());
  assert.notEqual(manage(restoredDir,"restore",backup.stdout).status,0);
  const recovered = await start(t,restoredDir);
  const after = client(recovered.url);
  await expect(after,"auth/login",{...credentials,password:replacement});
  assert.equal((await expect(after,"get",{id})).doc.region,"新地區");
  assert.deepEqual(await expect(after,"voice",{id,seq:voice.seq}),wav);
  await expect(after,"invitation",{token:invite.token},404);
  await expect(after,"auth/logout");
  assert.equal((await expect(after,"list")).session.isAdmin,false);
  for (const path of ["/", "/account", "/sw.js", "/manifest.webmanifest", "/js/app.js"]) {
    assert.equal((await fetch(recovered.url+path)).status,200,path);
  }
  for (const path of ["/data/journal/roam.sqlite","/server/auth.mjs","/media/","/.env"]) {
    assert.equal((await fetch(recovered.url+path)).status,404,path);
  }
});
