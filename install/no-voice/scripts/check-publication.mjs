import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";

const mode = process.argv[2];
if (!["--staged", "--history"].includes(mode)) throw Error("請使用 --staged 或 --history。");
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const records = mode === "--staged"
  ? [git("ls-files", "--stage", "-z")]
  : [...new Set(git("log", "--all", "--format=%T").trim().split("\n").filter(Boolean))]
    .map(tree => git("ls-tree", "-rz", tree));
const checked = new Map();
const blocked = new Set();
const migration = /^(?:install\/no-voice\/)?drizzle\/\d{4}_[a-z0-9_]+\.sql$/;
function privatePath(path) {
  if (migration.test(path) || path === ".env.example") return false;
  return /(?:^|\/)(?:\.env(?:$|\.)|\.dev\.vars|\.wrangler(?:\/|$)|(?:backups?|data|secrets?)\/|\.roam-export-|id_(?:rsa|ed25519)(?:$|\.)|(?:credentials|service[-_]?account)[^/]*\.json$|[^/]*(?:passphrase|password)\.(?:key|txt)$)/i.test(path)
    || /\.(?:sql|dump|bak|db(?:-wal|-shm)?|sqlite\d*(?:-(?:wal|shm|journal))?|wav|wave|roam(?:\.[^/]*)?|pem|key|p12|pfx|gz|tgz|tar|zip)$/i.test(path);
}
async function preamble(hash, limit) {
  // Bound memory even when a contributor stages a large binary under another name.
  const child = spawn("git", ["cat-file", "blob", hash], { stdio: ["ignore", "pipe", "inherit"] });
  const done = once(child, "close");
  const parts = [];
  let size = 0;
  for await (const chunk of child.stdout) {
    if (size < limit) parts.push(chunk.subarray(0, Math.min(chunk.length, limit - size)));
    size += chunk.length;
  }
  if ((await done)[0] !== 0) throw Error("無法讀取 Git 物件。");
  return Buffer.concat(parts).toString("latin1");
}
for (const listing of records) {
  for (const record of listing.split("\0").filter(Boolean)) {
    const tab = record.indexOf("\t"), path = record.slice(tab + 1);
    const [fileMode, type, id] = record.slice(0, tab).split(" ");
    if (privatePath(path)) { blocked.add(path); continue; }
    if (!fileMode.startsWith("100")) continue;
    const hash = mode === "--staged" ? type : id;
    const sql = migration.test(path);
    const cacheKey = hash + (sql ? ":migration" : "");
    if (!checked.has(cacheKey)) {
      const start = await preamble(hash, sql ? Infinity : 32);
      checked.set(cacheKey, {
        binary: start.startsWith("SQLite format 3\0") || start.startsWith("ROAMENC1") ||
          start.startsWith("\x1f\x8b") || (start.startsWith("RIFF") && start.slice(8, 12) === "WAVE"),
        // Public schema migrations may transform existing rows but must never seed private records.
        seeds: /(?:^|;)\s*(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO)\s+[`"\[]?(?:local_users|local_sessions|owner_setup|system_admin|trips|membership|invites|trackers|trip_posts)\b[^;]*?\bVALUES\s*\(/im.test(start)
      });
    }
    const found = checked.get(cacheKey);
    if (found.binary || (sql && found.seeds)) blocked.add(path);
  }
}
if (blocked.size) {
  console.error("提交內容含有私人資料檔或備份格式：\n" + [...blocked].map(p => "  " + JSON.stringify(p)).join("\n"));
  process.exitCode = 1;
} else console.log("公開檔案路徑、遷移與檔頭檢查通過。");
