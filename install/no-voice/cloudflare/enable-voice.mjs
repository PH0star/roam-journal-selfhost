import { open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

async function enable(configPath, bucketName) {
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucketName))
    throw Error("R2 名稱需為 3 至 63 個小寫英數字或連字號，開頭與結尾必須是英數字。");
  const lockPath = configPath + ".voice-upgrade.lock";
  const lock = await open(lockPath, "wx", 0o600);
  const next = lockPath + ".json";
  try {
    const original = await readFile(configPath, "utf8");
    const config = JSON.parse(original);
    const databases = config.d1_databases?.filter(item => item.binding === "DB") || [];
    const databaseId = databases[0]?.database_id || "";
    if (!config.name || databases.length !== 1 || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(databaseId)
      || databaseId === "00000000-0000-0000-0000-000000000000")
      throw Error("請在部署本站時建立的個人儲存庫執行，並確認設定檔含有現有 Worker 名稱及本站實際 D1 ID。");
    const entries = config.r2_buckets || [];
    const voice = entries.filter(item => item.binding === "VOICE");
    if (voice.length === 1 && voice[0].bucket_name === bucketName) {
      console.log("本站已綁定指定的 VOICE 儲存桶。");
      return;
    }
    if (voice.length) throw Error("本站已使用另一個 VOICE 儲存桶。請核對原儲存桶名稱，避免既有錄音失去連結。");
    const existing = config.r2_buckets;
    // Wrangler bindings share a namespace in the target Worker.
    const inUse = item => item && typeof item === "object"
      && (item.binding === "VOICE" || item.name === "VOICE" || Object.values(item).some(inUse));
    if (Object.hasOwn(config.vars || {}, "VOICE") || Object.entries(config).some(([section, value]) =>
      section !== "env" && section !== "r2_buckets" && inUse(value)))
      throw Error("VOICE 已由另一個 Worker 綁定使用，請先在本站設定中核對該名稱。");
    config.r2_buckets = [...entries, {binding: "VOICE", bucket_name: bucketName}];
    const updated = existing ? JSON.stringify(config, null, 2) + "\n"
      : original.replace(/\s*}\s*$/, ',\n  "r2_buckets": ' + JSON.stringify(config.r2_buckets) + '\n}\n');
    await writeFile(next, updated, {flag: "wx", mode: (await stat(configPath)).mode});
    await rename(next, configPath);
    console.log("已加入 VOICE 綁定。部署本次設定後，請從本站的旅伴互動試錄一則語音。");
  } finally {
    await lock.close();
    await rm(next, {force: true});
    await rm(lockPath, {force: true});
  }
}

try {
  const {values, positionals} = parseArgs({
    allowPositionals: true, options: {config: {type: "string", default: "wrangler.json"}}
  });
  if (positionals.length !== 1) throw Error("用法：npm run cf:enable-voice -- 私有儲存桶名稱");
  await enable(resolve(values.config), positionals[0]);
} catch (error) {
  console.error(error.code === "EEXIST" ? "設定正由另一個升級程序使用，請稍後再試。" : error.message);
  process.exitCode = 1;
}
