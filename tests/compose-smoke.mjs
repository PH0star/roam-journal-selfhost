// Run against a disposable, newly started Compose project.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newDoc } from "../public/js/model.js";

const folder = mkdtempSync(join(tmpdir(), "roam-compose-"));
const primary = "http://localhost:8080";
const restored = "http://localhost:18081";
const restoreEnv = {...process.env, PUBLIC_ORIGIN:restored, HOST_PORT:"18081", COMPOSE_PROJECT_NAME:"roam-ci-restore-" + randomBytes(4).toString("hex")};
const password = randomBytes(24).toString("hex");
const username = "compose-check";
const device = randomBytes(32).toString("hex");
function run(command, args, options = {}) {
  const result = spawnSync(command, args, {maxBuffer: 16 * 1024 * 1024, ...options});
  assert.equal(result.status, 0, command + " " + args[0] + " failed: " + (result.stderr || ""));
  return result.stdout.toString();
}
function client(origin) {
  let cookie = "";
  return async (action, body = {}) => {
    const response = await fetch(origin + "/api/" + action, {method:"POST",headers:{
      "Content-Type":"application/json", "X-Journal-Device":device, origin, cookie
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
  const code = run("docker",["compose","exec","-T","app","node","server/manage.mjs","setup-code"]).trim();
  await app("auth/setup",{code,username,password});
  await app("create",{id,doc:newDoc("容器驗證","2030-01-15",1,"測試地區","站主")});
  run("docker",["compose","up","-d","--force-recreate","--wait","app"]);
  assert.equal((await app("get",{id})).doc.name,"容器驗證");
  run("sh",["scripts/backup.sh",folder]);
  const files = readdirSync(folder).filter(name => name.endsWith(".roam.gz"));
  assert.equal(files.length,1);
  run("docker",["compose","build","app"],{env:restoreEnv});
  run("docker",["compose","run","--rm","--no-deps","-T","app","node","server/manage.mjs","restore"],{
    env:restoreEnv,input:readFileSync(join(folder,files[0]))
  });
  run("docker",["compose","up","-d","--wait"],{env:restoreEnv});
  const copy = client(restored);
  await copy("auth/login",{username,password});
  assert.equal((await copy("get",{id})).doc.name,"容器驗證");
  console.log("空庫安裝、容器重建、備份及獨立資料區還原通過。");
} finally {
  // The restore project above is newly generated for this test run.
  run("docker",["compose","down","--volumes"],{env:restoreEnv});
  rmSync(folder,{recursive:true,force:true});
}
