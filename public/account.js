import { ownerApproval } from "./owner-approval.js";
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
  logout: ["本站帳號", "", "登出"]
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
byId("switch").onclick = () => show(mode === "login" ? "register" : "login");
byId("recovery").onclick = () => show("recover");
form.addEventListener("submit", async event => {
  event.preventDefault();
  const button = byId("submit");
  button.disabled = true;
  try {
    const data = Object.fromEntries(new FormData(form));
    if (mode === "register") data.invite = invite;
    await api(mode, data);
    location.replace(home);
  } catch (error) {
    byId("error").textContent = error.message || "暫時無法連線。";
  } finally {
    button.disabled = false;
  }
});
try {
  state = await api("status");
  show(state.setup ? "setup" : state.username ? "logout" : "login");
} catch {
  byId("hint").textContent = "無法連到本站。請連上網路，再重新開啟帳號頁面。";
}
