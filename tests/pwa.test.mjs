import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync, readdirSync} from "node:fs";
import {runInNewContext} from "node:vm";

const publicFolder = new URL("../public/", import.meta.url);
const asset = path => readFileSync(new URL(path.replace(/^\//, ""), publicFolder));

function installClient(t) {
  const win = new EventTarget();
  const display = new EventTarget();
  const button = {hidden: false};
  const nav = {userAgent: "", platform: "", maxTouchPoints: 0};
  display.matches = false;
  win.matchMedia = () => display;
  for (const [key, value] of Object.entries({
    window: win, navigator: nav, document: {querySelectorAll: () => [button]}
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, value});
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  return {win, display, button, nav};
}

test("installation uses one native prompt per gesture and hides the entry in standalone mode", async t => {
  const {win, display, button} = installClient(t);
  const {isInstalled, offerInstallation} = await import("../public/js/pwa.js?prompt");
  assert.equal(await offerInstallation(), "instructions");
  let calls = 0, decide;
  const choice = new Promise(resolve => { decide = resolve; });
  const event = Object.assign(new Event("beforeinstallprompt", {cancelable: true}), {
    prompt: () => { calls++; }, userChoice: choice
  });
  win.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  const first = offerInstallation();
  assert.equal(calls, 1);
  assert.equal(await offerInstallation(), "handled");
  decide({outcome: "dismissed"});
  await first;
  assert.equal(await offerInstallation(), "instructions");
  assert.equal(isInstalled(), false);
  display.matches = true;
  display.dispatchEvent(new Event("change"));
  assert.equal(button.hidden, true);
  display.matches = false;
  display.dispatchEvent(new Event("change"));
  assert.equal(button.hidden, false);
  win.dispatchEvent(new Event("appinstalled"));
  assert.equal(button.hidden, true);
  assert.equal(await offerInstallation(), "handled");
});

test("manual installation covers iPhone, desktop-class iPad, Android and desktop browsers", async t => {
  const {nav} = installClient(t);
  const {installInstructions, isInstalled} = await import("../public/js/pwa.js?guide");
  const guide = () => installInstructions().steps.join(" ");
  nav.userAgent = "iPhone";
  assert.match(guide(), /Safari.*加入主畫面/);
  Object.assign(nav, {userAgent: "Version/18 Safari/605", platform: "MacIntel", maxTouchPoints: 5});
  assert.equal(installInstructions().ios, true);
  nav.maxTouchPoints = 0;
  assert.match(guide(), /加入 Dock/);
  Object.assign(nav, {platform: "Linux", userAgent: "Android"});
  assert.match(guide(), /Chrome.*安裝/);
  Object.assign(nav, {platform: "Win32", userAgent: "Chrome"});
  assert.match(guide(), /Edge/);
  nav.standalone = true;
  assert.equal(isInstalled(), true);
});

test("the offline shell opens at the app root and keeps invitations, account APIs and external requests online", async () => {
  const origin = "https://journal.example";
  const manifest = JSON.parse(asset("manifest.webmanifest"));
  assert.deepEqual([manifest.id, manifest.start_url, manifest.scope, manifest.display], ["/", "/", "/", "standalone"]);
  for (const icon of manifest.icons) {
    const png = asset(icon.src);
    assert.equal(png.readUInt32BE(16) + "x" + png.readUInt32BE(20), icon.sizes);
  }
  const handlers = new Map(), cached = new Map();
  const oldKey = "roam-selfhost-shell-previous";
  const otherKey = "unrelated-cache";
  const keys = new Set([oldKey, otherKey]);
  const cache = {
    async addAll(requests) {
      for (const request of requests) {
        const url = new URL(request.url);
        assert.equal(request.cache, "reload");
        assert.equal(url.origin, origin);
        cached.set(url.pathname, asset(url.pathname));
      }
    },
    async match(path) { return cached.has(path) ? new Response(cached.get(path)) : undefined; }
  };
  let claimed = false, online = false;
  runInNewContext(asset("sw.js").toString(), {
    URL, Request, Response,
    self: {location: {origin}, clients: {claim: async () => { claimed = true; }}, addEventListener: (type, fn) => handlers.set(type, fn)},
    caches: {open: async key => {keys.add(key); return cache;}, keys: async () => [...keys], delete: async key => keys.delete(key)},
    fetch: async () => { if (!online) throw Error("offline"); return new Response("online", {status: 403}); }
  });
  let pending;
  handlers.get("install")({waitUntil: task => { pending = task; }});
  await pending;
  assert.ok(keys.has(oldKey));
  assert.equal(claimed, false);
  for (const module of readdirSync(new URL("js/", publicFolder))) assert.ok(cached.has("/js/" + module), module);
  assert.equal([...cached.keys()].some(path => path.startsWith("/api/")), false);
  handlers.get("activate")({waitUntil: task => { pending = task; }});
  await pending;
  assert.ok(!keys.has(oldKey) && keys.has(otherKey) && claimed);
  const request = (path, mode, method = "GET") => {
    let response;
    handlers.get("fetch")({request: {url: new URL(path, origin).href, mode, method}, respondWith: promise => {response = promise;}});
    return response;
  };
  assert.match(await (await request("/", "navigate")).text(), /src="\/js\/app\.js"/);
  assert.ok((await request("/js/pwa.js", "cors")).ok);
  for (const icon of manifest.icons) {
    const response = await request(icon.src, "cors");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), asset(icon.src));
  }
  for (const path of ["/api/get", "/api/voice", "/account", "/callback", "https://tiles.example/js/app.js"]) {
    assert.equal(request(path, "navigate"), undefined);
  }
  assert.equal(request("/api/list", "cors", "POST"), undefined);
  online = true;
  assert.equal((await request("/", "navigate")).status, 403);
});
