import { existsSync } from "node:fs";
import { join } from "node:path";
import { issueOwnerCode } from "./auth.mjs";
import { exportBackup, importBackup } from "./backup.mjs";
import { dataRoot, openDatabase } from "./storage.mjs";

process.umask(0o077);
const action = process.argv[2];
const root = dataRoot();
try {
  if (action === "backup") {
    if (process.stdout.isTTY) throw Error("請將標準輸出導向備份檔。");
    await exportBackup(root, process.stdout);
  } else if (action === "restore") {
    if (process.stdin.isTTY) throw Error("請以標準輸入傳入備份檔。");
    await importBackup(root, process.stdin, { allowLegacy: !process.argv.includes("--encrypted") });
    console.error("已還原旅程與語音，站主可使用原帳號登入。");
  } else if (["setup-code", "reset-code"].includes(action)) {
    if (!existsSync(join(root, "journal", "roam.sqlite"))) throw Error("請先啟動旅途手帳，讓本站建立資料庫。");
    const sql = openDatabase(root);
    try {
      console.log(issueOwnerCode(sql, action === "reset-code"));
      console.error("此碼限本站使用，15 分鐘內有效。請在本站的帳號頁面輸入。");
    } finally { sql.close(); }
  } else {
    throw Error("用法：node server/manage.mjs setup-code | reset-code | backup | restore");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
