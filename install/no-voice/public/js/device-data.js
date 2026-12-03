import { advanceHistory, itineraryHistory } from "./history.js";

const prefix = "roam-selfhost-v1:";
const generationKey = "roam-selfhost-generation";
const lockName = "roam-selfhost-device";
const memory = new Map();
function generation() {
  try { return localStorage.getItem(generationKey); } catch { return null; }
}
const initialGeneration = generation();
let suspended = false;
export function deviceActive() {
  return !suspended && initialGeneration === generation();
}
export function read(key, fallback = null) {
  if (!deviceActive()) return fallback;
  try {
    const value = localStorage.getItem(prefix + key);
    return value === null ? fallback : JSON.parse(value);
  } catch { return memory.get(key) ?? fallback; }
}
export function write(key, value) {
  if (!deviceActive()) return false;
  memory.set(key, value);
  try { localStorage.setItem(prefix + key, JSON.stringify(value)); return true; }
  catch { return false; }
}
function keys() {
  return Object.keys(localStorage).filter(key => key.startsWith(prefix));
}
function leaveOldPage() {
  suspended = true;
  memory.clear();
  window.location.replace("/account");
}
window.addEventListener("storage", event => {
  if ((event.key === generationKey || event.key === null) && initialGeneration !== generation()) leaveOldPage();
});
window.addEventListener("pageshow", event => {
  if (event.persisted) {
    if (initialGeneration !== generation()) leaveOldPage();
    else window.location.reload();
  }
});

// Hold a shared lock while a journal can edit. Navigation to the account page releases it.
export async function protectJournalTab() {
  if (!navigator.locks) return;
  let release, acquired;
  const ready = new Promise(resolve => { acquired = resolve; });
  const lifetime = new Promise(resolve => { release = resolve; });
  window.addEventListener("pagehide", () => { suspended = true; release(); }, { once: true });
  navigator.locks.request(lockName, { mode: "shared" }, async () => {
    if (initialGeneration !== generation()) leaveOldPage();
    acquired();
    await lifetime;
  }).catch(() => { suspended = true; acquired(); });
  await ready;
}
export async function withAccountLock(operation) {
  const checked = () => {
    if (!deviceActive()) throw Error("此裝置的登入狀態已更新，請重新開啟帳號頁。");
    return operation();
  };
  return navigator.locks ? navigator.locks.request(lockName, { mode: "shared" }, checked) : checked();
}
function pendingRooms() {
  const rooms = [];
  for (const key of keys()) {
    const match = /^(?:account:([^:]+):)?room:(.+)$/.exec(key.slice(prefix.length));
    if (!match) continue;
    const snapshot = JSON.parse(localStorage.getItem(key));
    if (snapshot === null) continue;
    if (!snapshot.base || (snapshot.queue !== undefined && !Array.isArray(snapshot.queue)))
      throw Error("此裝置有無法辨識的旅程快照，已保留資料。");
    if (snapshot.needCreate || snapshot.queue?.length)
      rooms.push({ key, scope: match[1], id: match[2], snapshot });
  }
  return rooms;
}
async function syncRoom({ key, id, snapshot }, session, request, draftDocument) {
  const call = (action, data) => request(action, { ...data, id, expectedScope: session.scope });
  if (snapshot.needCreate) {
    if (!session.canCreate || snapshot.role !== "owner") throw Error("請先使用原身分同步旅程草稿。");
    const doc = draftDocument(snapshot);
    await call("create", { doc });
    const remote = await call("get", {});
    if (remote.role !== "owner" || JSON.stringify(remote.doc) !== JSON.stringify(doc))
      throw Error("旅程草稿與站內資料不同，請先回到旅程確認。");
    snapshot.needCreate = false;
    snapshot.queue = [];
    localStorage.setItem(key, JSON.stringify(snapshot));
    return;
  }
  const remote = await call("get", {});
  if (remote.member !== snapshot.member || remote.role !== snapshot.role)
    throw Error("旅伴權限已變更，請先確認此旅程的待同步編輯。");
  while (snapshot.queue.length) {
    const command = snapshot.queue[0];
    const edit = Array.isArray(command) ? { ...snapshot.queueMeta?.[0], ops: command } : command;
    const result = await call("save", { ops: edit.ops });
    if (edit.type) snapshot.history = advanceHistory(itineraryHistory(snapshot.history), edit);
    // Checkpoint each confirmed command. A retry after a lost reply is idempotent.
    snapshot.base = result.doc;
    snapshot.rev = result.rev;
    snapshot.queue.shift();
    snapshot.queueMeta?.shift();
    localStorage.setItem(key, JSON.stringify(snapshot));
  }
}
async function checkOlderTabs() {
  const worker = navigator.serviceWorker?.controller;
  if (!worker) return;
  const channel = new MessageChannel();
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("本站剛更新，請關閉本站所有分頁與 PWA，再重新開啟帳號頁。")), 2500);
      channel.port1.onmessage = event => {
        clearTimeout(timer);
        if (event.data?.editing === false) resolve();
        else reject(Error("請先關閉本站的其他旅程分頁或已開啟的 PWA。"));
      };
      worker.postMessage("check-device-cleanup", [channel.port2]);
    });
  } finally {
    channel.port1.close();
  }
}
export async function clearDevice(request, draftDocument, logout) {
  if (!navigator.locks) throw Error("這個瀏覽器無法協調分頁清除。請在安全連線更新瀏覽器後重試。");
  await navigator.locks.request(lockName, { ifAvailable: true }, async lock => {
    if (!lock) throw Error("請先關閉本站的其他旅程分頁或已開啟的 PWA，再按一次清除。");
    if (!deviceActive()) throw Error("此裝置狀態已變更，請重新開啟帳號頁。");
    await checkOlderTabs();
    const rooms = pendingRooms();
    const { session } = await request("list");
    const toSync = [];
    for (const room of rooms) {
      const { scope, snapshot, id } = room;
      if ((scope && scope !== session.scope) || (snapshot.scope && snapshot.scope !== session.scope))
        throw Error("有其他身分的待同步編輯。請先以原身分回到旅程完成同步。");
      if (!scope && !snapshot.scope) {
        // Earlier releases could leave a second, unattributed queue after recovering a draft.
        // Never send those operations. Only an identical, independently verified server copy is safe.
        const remote = await request("get", { id, expectedScope: session.scope });
        if (remote.role !== snapshot.role || remote.member !== snapshot.member ||
            JSON.stringify(remote.doc) !== JSON.stringify(draftDocument(snapshot)))
          throw Error("有舊版旅程的待同步編輯，請先以原身分回到旅程確認草稿。");
      } else toSync.push(room);
    }
    for (const room of toSync) await syncRoom(room, session, request, draftDocument);
    for (const id of read("stop-gps", [])) await request("geo-stop", { id, kind: "browser", expectedScope: session.scope });
    // Check storage is writable before closing the server session. A fresh marker
    // also prevents pages restored from the back/forward cache from writing old snapshots.
    const marker = crypto.randomUUID();
    const probe = prefix + "cleanup-probe";
    localStorage.setItem(probe, marker);
    localStorage.removeItem(probe);
    await logout();
    localStorage.setItem(generationKey, marker);
    suspended = true;
    for (const key of keys()) localStorage.removeItem(key);
    memory.clear();
  });
}
