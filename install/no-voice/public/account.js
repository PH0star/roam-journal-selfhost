import { ownerApproval } from "./owner-approval.js";
import { api as journal, draftDocument } from "./js/journal-client.js";
import { clearDevice, withAccountLock } from "./js/device-data.js";
const byId = id => document.getElementById(id);
const form = byId("account-form");
const token = new URLSearchParams(location.hash.slice(1)).get("invite");
const invite = /^[a-f0-9]{64}$/.test(token || "") ? token : "";
const home = invite ? "/#invite=" + invite : "/";
byId("return").href = home;
const copy = {
  login: ["登入本站", "輸入在這個旅途手帳建立的帳號。", "登入"],
  register: ["建立旅伴帳號", "取一個本站帳號並設定至少 12 個字元的密碼。登入後可在另一台裝置接續旅程。", "建立帳號"],
  setup: ["建立本站站主", "在伺服器執行 setup-code 取得一次性設定碼，再設定站主帳號與至少 12 個字元的密碼。", "完成設定"],
  recover: ["重設站主密碼", "在伺服器執行 reset-code 取得一次性設定碼，設定新密碼後可重新管理本站。", "更新密碼"],
  logout: ["本站帳號", "", "登出並保留離線資料"]
};
let state, mode;
let approvalRequest = 0;
function showApproval(next) {
  const request = ++approvalRequest;
  const active = state.setupProvider === "cloudflare" && ["setup","recover"].includes(next);
  byId("cloud-approval").hidden = !active;
  form.elements.code.readOnly = active;
  form.elements.code.value = "";
  byId("approval-sql").value = "";
  if (!active) return;
  byId("hint").textContent = "在 Cloudflare 開啟本站的 D1 資料庫，進入 Console 執行下方授權指令，再回到此頁送出。授權有效 15 分鐘。";
  ownerApproval(next).then(({code, sql}) => {
    if (approvalRequest !== request) return;
    form.elements.code.value = code;
    byId("approval-sql").value = sql;
  }).catch(() => { byId("error").textContent = "請使用本站的 HTTPS 網址重新開啟。"; });
}
byId("copy-approval").onclick = async () => {
  const field = byId("approval-sql");
  try {
    await navigator.clipboard.writeText(field.value);
    byId("copy-status").textContent = "已複製授權指令。";
  } catch {
    field.focus();
    field.select();
    byId("copy-status").textContent = "已選取指令，請使用系統複製功能。";
  }
};
async function api(action, data = {}) {
  const response = await fetch("/api/auth/" + action, {method: "POST", credentials: "same-origin",
    headers: {"Content-Type": "application/json"}, body: JSON.stringify(data)});
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}
function show(next) {
  mode = next;
  const [title, hint, button] = copy[mode];
  byId("title").textContent = title;
  byId("hint").textContent = mode === "logout" ? "目前登入的帳號為 " + state.username : hint;
  byId("error").textContent = "";
  form.hidden = false;
  byId("device-settings").hidden = !["login", "logout"].includes(mode);
  byId("device-settings").open = mode === "logout";
  const upgrade=byId("upgrade-voice");
  upgrade.hidden = !(mode === "logout" && state.isAdmin && state.setupProvider === "cloudflare" && state.voiceEnabled === false);
  if (!upgrade.hidden && location.hash === "#upgrade-voice") upgrade.open = true;
  const fields = {username: !["recover","logout"].includes(mode), code: ["setup","recover"].includes(mode), password: mode !== "logout"};
  for (const [key, visible] of Object.entries(fields)) {
    const input = form.elements[key];
    input.parentElement.hidden = !visible;
    input.disabled = !visible;
    input.required = visible;
  }
  byId("copy-status").textContent = "";
  showApproval(mode);
  form.elements.password.value = "";
  form.elements.password.autocomplete = mode === "login" ? "current-password" : "new-password";
  byId("submit").textContent = button;
  byId("switch").hidden = !(mode === "recover" || mode === "register" || (invite && mode === "login"));
  byId("switch").textContent = mode === "login" ? "使用邀請建立帳號" : "回到登入";
  byId("recovery").hidden = mode !== "login";
}
byId("upgrade-repo").onsubmit = event => {
  event.preventDefault();
  const input = event.currentTarget.elements.repo;
  const match = /^https:\/\/github\.com\/([a-z0-9-]+)\/([a-z0-9_.-]+)\/?$/i.exec(input.value.trim());
  const repo = match?.[2].replace(/\.git$/i, "");
  if (!repo || repo === "." || repo === ".." || (match[1]+"/"+repo).toLowerCase() === "ph0star/roam-journal-selfhost") {
    input.setCustomValidity("請填寫當初部署本站時建立在你名下的 GitHub 儲存庫網址。");
    input.reportValidity();
    return;
  }
  location.assign("https://github.com/"+match[1]+"/"+repo+"/actions/workflows/upgrade-voice.yml");
};
byId("upgrade-repo").elements.repo.oninput = event => event.target.setCustomValidity("");
byId("switch").onclick = () => show(mode === "login" ? "register" : "login");
byId("recovery").onclick = () => show("recover");
form.addEventListener("submit", async event => {
  event.preventDefault();
  const button = byId("submit");
  button.disabled = true;
  try {
    const data = Object.fromEntries(new FormData(form));
    if (mode === "register") data.invite = invite;
    await withAccountLock(() => api(mode, data));
    location.replace(home);
  } catch (error) {
    byId("error").textContent = error.message || "暫時無法連線。";
  } finally {
    button.disabled = false;
  }
});
byId("clear-device").onclick = async () => {
  if (!window.confirm("同步完成後會登出並清除本機資料。要繼續嗎？")) return;
  const button = byId("clear-device"), status = byId("error");
  button.disabled = byId("submit").disabled = true;
  status.textContent = "正在確認並同步這個裝置的旅程…";
  try {
    await clearDevice(journal, draftDocument, () => api("logout"));
    location.replace("/account?cleared=1");
  } catch (error) {
    status.textContent = "尚未清除裝置資料。" + (error.message || "請確認連線後重試。");
  } finally {
    button.disabled = byId("submit").disabled = false;
  }
};
try {
  state = await api("status");
  show(state.setup ? "setup" : state.username ? "logout" : "login");
  if (new URLSearchParams(location.search).get("cleared") === "1") {
    history.replaceState(null, "", "/account");
    byId("hint").textContent = "已登出，這個瀏覽器的本站旅程快照與匿名身分已清除。";
  }
} catch {
  byId("hint").textContent = "無法連到本站。請連上網路，再重新開啟帳號頁面。";
}
