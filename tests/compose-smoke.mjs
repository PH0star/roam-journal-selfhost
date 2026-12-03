// Run against a disposable, newly started Compose project.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newDoc } from "../public/js/model.js";

const folder = mkdtempSync(join(tmpdir(), "roam-compose-"));
process.env.ROAM_BACKUP_PASSPHRASE_FILE = join(folder, "archive-passphrase.txt");
writeFileSync(process.env.ROAM_BACKUP_PASSPHRASE_FILE, randomBytes(32).toString("hex"), {mode:0o600});
const primary = "http://localhost:8080";
const restored = "http://localhost:18081";
const restoreEnv = {...process.env, PUBLIC_ORIGIN:restored, HOST_PORT:"18081", COMPOSE_PROJECT_NAME:"roam-ci-restore-" + randomBytes(4).toString("hex")};
const password = randomBytes(24).toString("hex");
const username = "compose-check";
const device = randomBytes(32).toString("hex");
function run(command, args, {env = process.env, input} = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, {env, maxBuffer: 16 * 1024 * 1024}, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
    child.stdin.on("error", reject);
    child.stdin.end(input);
  });
}
function client(origin) {
  let cookie = "";
  return async (action, body = {}) => {
    const response = await fetch(origin + "/api/" + action, {method:"POST",headers:{
      "Content-Type":"application/json", "X-Journal-Device":device, origin, cookie, connection:"close"
    }, body:JSON.stringify(body)});
    if (response.headers.has("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
    const data = await response.json();
    assert.equal(response.status, 200, action + " " + (data.error || ""));
    return data;
  };
}
try {
  const app = client(primary), id = randomUUID();
  assert.deepEqual((await app("list")).trips, []);
  const code = (await run("docker",["compose","exec","-T","app","node","server/manage.mjs","setup-code"])).trim();
  await app("auth/setup",{code,username,password});
  await app("create",{id,doc:newDoc("容器驗證","2030-01-15",1,"測試地區","站主")});
  console.log("已建立空庫、站主與測試旅程。");
  await run("docker",["compose","up","-d","--force-recreate","--wait","app"]);
  assert.equal((await app("get",{id})).doc.name,"容器驗證");
  console.log("容器重建後仍能讀取原旅程。");
  await run("sh",["scripts/backup.sh",folder]);
  const files = readdirSync(folder).filter(name => name.endsWith(".roam.enc"));
  assert.equal(files.length,1);
  await run("docker",["compose","build","app"],{env:restoreEnv});
  await run("sh",["scripts/restore.sh",join(folder,files[0])],{env:restoreEnv});
  await run("docker",["compose","up","-d","--wait"],{env:restoreEnv});
  const copy = client(restored);
  await copy("auth/login",{username,password});
  assert.equal((await copy("get",{id})).doc.name,"容器驗證");
  console.log("空庫安裝、容器重建、備份及獨立資料區還原通過。");
} finally {
  // The restore project above is newly generated for this test run.
  await run("docker",["compose","down","--volumes"],{env:restoreEnv});
  rmSync(folder,{recursive:true,force:true});
}
