import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const scope = "verified-user";
const prefix = "roam-selfhost-v1:";
async function fixture(t) {
  const storage = Object.create({
    getItem(key) { return Object.hasOwn(this, key) ? this[key] : null; },
    setItem(key, value) { this[key] = String(value); },
    removeItem(key) { delete this[key]; }
  });
  const win = new EventTarget(), nav = {locks:{request: async (_name, _options, fn) => fn({})}};
  for (const [key, value] of Object.entries({window:win, navigator:nav, localStorage:storage})) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {value, configurable:true});
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  const data = await import("../public/js/device-data.js?" + randomUUID());
  const calls = [];
  let signedOut = false;
  const request = async (action, body) => {
    calls.push(action);
    if (action === "list") return {session:{scope, canCreate:true}};
    assert.equal(body.expectedScope, scope);
    const snapshot = {role:"owner",member:"m",doc:{name:"trip"},rev:2};
    return snapshot;
  };
  const logout = async () => { signedOut = true; };
  const clear = (call = request) => data.clearDevice(call, snapshot => snapshot.base, logout);
  const saveRoom = (key, overrides = {}) => data.write(key, {
    scope, base:{name:"trip"}, role:"owner", member:"m", queue:[[{k:"region"}]], ...overrides
  });
  return {storage, nav, data, calls, request, clear, saveRoom, signedOut:() => signedOut};
}
test("clear synchronizes every room and legacy draft, signs out, and rotates only this site's local identity", async t => {
  const f = await fixture(t);
  f.saveRoom("account:" + scope + ":room:a");
  f.saveRoom("room:b", {needCreate:true});
  f.data.write("device", randomUUID());
  f.data.write("stop-gps", ["a"]);
  f.storage.setItem("unrelated", "keep");
  await f.clear();
  assert.equal(f.signedOut(), true);
  assert.deepEqual(f.calls, ["list","get","save","create","get","geo-stop"]);
  assert.equal(f.storage.getItem("unrelated"), "keep");
  assert.equal(Object.keys(f.storage).filter(k => k.startsWith(prefix)).length, 0);
  assert.equal(f.data.write("device","old"), false);
});
test("a foreign or unidentified draft, an open tab, and a failed connection all preserve local edits", async t => {
  const f = await fixture(t);
  f.saveRoom("room:own");
  f.saveRoom("account:other:room:other", {scope:"other"});
  await assert.rejects(f.clear(), /其他身分/);
  assert.deepEqual(f.calls, ["list"]);
  f.storage.removeItem(prefix + "account:other:room:other");
  f.saveRoom("room:unidentified", {needCreate:true, scope:undefined,base:{name:"unsaved draft"}});
  await assert.rejects(f.clear(), /舊版旅程/);
  f.storage.removeItem(prefix + "room:unidentified");
  await assert.rejects(f.clear(async () => {throw Error("offline");}), /offline/);
  f.nav.locks.request = async (_name,_opts,fn) => fn(null);
  await assert.rejects(f.clear(), /其他旅程分頁/);
  assert.equal(f.data.read("room:own").queue.length, 1);
  assert.equal(f.signedOut(), false);
});
test("an old duplicate is cleared only when its complete document and membership already match the server", async t => {
  const f = await fixture(t);
  f.saveRoom("room:old", {scope:undefined});
  await f.clear();
  assert.deepEqual(f.calls, ["list","get"]);
  assert.equal(f.signedOut(),true);
});
test("a conflict checkpoints only acknowledged commands and a retry completes the remaining queue", async t => {
  const f = await fixture(t);
  f.saveRoom("room:changes", {queue:[[{k:"first"}],[{k:"last"}]]});
  await assert.rejects(f.clear(async (action,body) => {
    if (action === "save" && body.ops[0].k === "last") throw Error("conflict");
    return f.request(action,body);
  }), /conflict/);
  assert.equal(f.signedOut(), false);
  assert.deepEqual(f.data.read("room:changes").queue, [[{k:"last"}]]);
  await f.clear();
  assert.equal(f.signedOut(), true);
});
