const standalone = typeof window === "undefined" ? null : window.matchMedia("(display-mode: standalone)");
let pendingPrompt = null;
let promptOpen = false;
let installedHere = false;

export function isInstalled() {
  return installedHere || !!standalone?.matches || navigator.standalone === true;
}

function refreshInstallButtons() {
  for (const button of document.querySelectorAll('[data-action="install-app"]')) {
    button.hidden = isInstalled();
  }
}

if (standalone) {
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    pendingPrompt = event;
  });
  window.addEventListener("appinstalled", () => {
    installedHere = true;
    pendingPrompt = null;
    refreshInstallButtons();
  });
  standalone.addEventListener?.("change", refreshInstallButtons);
  if (window.isSecureContext && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js", {scope: "/", updateViaCache: "none"}).catch(() => {});
  }
}

// A native prompt is single-use and must be opened during the original click.
export async function offerInstallation() {
  if (isInstalled() || promptOpen) return "handled";
  if (!pendingPrompt) return "instructions";
  const event = pendingPrompt;
  pendingPrompt = null;
  promptOpen = true;
  try {
    await event.prompt();
    await event.userChoice;
    return "handled";
  } catch {
    return "instructions";
  } finally {
    promptOpen = false;
  }
}

export function installInstructions() {
  const {userAgent, platform, maxTouchPoints} = navigator;
  if (/iPad|iPhone|iPod/i.test(userAgent) || (platform === "MacIntel" && maxTouchPoints > 1)) {
    return {ios: true, steps: [
      "在 Safari 開啟旅途手帳，點選「分享」。",
      "選擇「加入主畫面」。若看到「打開為網頁 App」，請開啟它，再點「加入」。"
    ]};
  }
  if (/Android/i.test(userAgent)) {
    return {steps: [
      "在 Chrome 開啟旅途手帳，點選右上角的「更多」選單。",
      "選擇「安裝應用程式」或「加入主畫面」，再點「安裝」。"
    ]};
  }
  if (/Mac/i.test(platform) && /Version\/.*Safari\//.test(userAgent)) {
    return {steps: [
      "在 Safari 的「檔案」選單選擇「加入 Dock」。",
      "按「加入」，之後就能從 Dock 開啟旅途手帳。"
    ]};
  }
  return {steps: [
    "在電腦的 Chrome 或 Edge 開啟旅途手帳。",
    "點選網址列的安裝圖示，或在瀏覽器選單選擇安裝這個網站。"
  ]};
}
