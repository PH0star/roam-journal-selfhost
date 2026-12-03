import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { link, lstat, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { unstable_readConfig } from "wrangler";
import { importBackup, exportBackup } from "../server/backup.mjs";
import { backupPassphrase } from "../server/backup-crypto.mjs";
import { digest, openDatabase } from "../server/storage.mjs";

const bin = join(dirname(fileURLToPath(import.meta.resolve("wrangler/package.json"))), "bin/wrangler.js");
const transient = new Set([
  "auth_attempts",
  "local_sessions",
  "owner_setup",
  "schema_migrations",
  "cloud_media"
]);
const quoted = (name) => '"' + name.replaceAll('"', '""') + '"';
function tables(db) {
  return db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name")
    .all()
    .map((row) => row.name)
    .filter((name) => !transient.has(name));
}
function localVersions(db) {
  return db
    .prepare("SELECT name FROM schema_migrations ORDER BY name")
    .all()
    .map((row) => row.name);
}
function matchVersions(expected, actual) {
  if (JSON.stringify(expected) !== JSON.stringify(actual))
    throw Error("備份工具與 D1 的資料表版本不同。請使用該站部署的版本並確認遷移完成。");
}
function audioKeys(db, api) {
  const keys = db
    .prepare(
      "SELECT DISTINCT audio_key AS key FROM trip_posts WHERE kind='voice' AND ready=1 ORDER BY audio_key"
    )
    .all()
    .map(({ key }) => {
      if (typeof key !== "string" || !key.startsWith("voice/")) throw Error("語音索引無效。");
      return key;
    });
  if (keys.length && !api.hasVoiceBucket)
    throw Error("這份資料含有語音。請先綁定本站私有 R2 儲存桶 VOICE，再執行整站備份或還原。");
  return keys;
}
function cloud(configPath, remote) {
  const config = unstable_readConfig({ config: configPath });
  const database = config.d1_databases?.find((entry) => entry.binding === "DB");
  const bucket = config.r2_buckets?.find((entry) => entry.binding === "VOICE")?.bucket_name;
  if (!database) throw Error("設定檔缺少本站 D1 的 DB 綁定。");
  if (remote && (!database.database_id || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(database.database_id)))
    throw Error("請使用部署後含有本站實際 D1 ID 的設定檔。");
  const target = remote ? "--remote" : "--local";
  const cliEnv = { ...process.env };
  delete cliEnv.ROAM_BACKUP_PASSPHRASE;
  delete cliEnv.ROAM_BACKUP_PASSPHRASE_FILE;
  function run(args, json = false) {
    let stdout;
    try {
      stdout = execFileSync(process.execPath, [bin, ...args, target, "--config", configPath], {
        encoding: "utf8",
        maxBuffer: 4 * 1024 * 1024,
        stdio: ["ignore", json ? "pipe" : "ignore", "pipe"],
        env: {
          ...cliEnv,
          CI: "true",
          WRANGLER_SEND_METRICS: "false",
          WRANGLER_LOG: json ? "log" : "error",
          NO_COLOR: "1"
        }
      });
    } catch {
      throw Error(
        "Cloudflare 指令未完成（" +
          args.slice(0, 3).join(" ") +
          "）。請確認網路、綁定、權限與資料是否仍存在。"
      );
    }
    return json ? JSON.parse(stdout)[0].results : null;
  }
  return {
    hasVoiceBucket: Boolean(bucket),
    exportData(path, names) {
      run([
        "d1",
        "export",
        "DB",
        "--output",
        path,
        "--no-schema",
        "--skip-confirmation",
        ...names.flatMap((name) => ["--table", name])
      ]);
    },
    query(sql) {
      return run(["d1", "execute", "DB", "--command", sql, "--json"], true);
    },
    importData(path) {
      run(["d1", "execute", "DB", "--file", path, "--yes"]);
    },
    get(key, path) {
      run(["r2", "object", "get", bucket + "/" + key, "--file", path]);
    },
    put(key, path) {
      run(["r2", "object", "put", bucket + "/" + key, "--file", path, "--content-type", "audio/wav"]);
    }
  };
}

// Wrangler's data-only dump uses SQLite literals; a quoted value can span lines.
async function loadData(db, path) {
  let statement = "",
    quote = "";
  db.exec("BEGIN");
  try {
    for await (const line of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) {
      if (!quote && line.trimStart().startsWith("--")) continue;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        statement += c;
        if (quote) {
          if (c === quote) {
            if (line[i + 1] === quote) statement += line[++i];
            else quote = "";
          }
        } else if (c === "'" || c === '"' || c === "`") quote = c;
        else if (c === ";") {
          db.exec(statement);
          statement = "";
        }
      }
      if (statement) statement += "\n";
    }
    if (statement.trim() || quote) throw Error("D1 匯出檔不完整。");
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
async function backup(api, path) {
  const passphrase = await backupPassphrase();
  try {
    await lstat(path);
    throw Error("這個備份檔名已存在，請使用新檔名。");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const temp = await mkdtemp(join(dirname(path), ".roam-export-"));
  let db;
  try {
    const root = join(temp, "site");
    db = openDatabase(root, { migrate: true });
    const names = tables(db);
    db.exec("CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)");
    const dump = join(temp, "snapshot.sql");
    api.exportData(dump, [...names, "cloud_media", "d1_migrations", "sqlite_sequence"]);
    await loadData(db, dump);
    matchVersions(
      localVersions(db),
      db
        .prepare("SELECT name FROM d1_migrations ORDER BY id")
        .all()
        .map((row) => row.name)
    );
    const prefix = db.prepare("SELECT prefix FROM cloud_media WHERE slot=1").get()?.prefix || "";
    if (prefix && !/^restored\/[a-f0-9]{64}\/$/.test(prefix)) throw Error("語音目錄格式無效。");
    const keys = audioKeys(db, api);
    db.exec(
      "DROP TABLE d1_migrations; DELETE FROM cloud_media; DELETE FROM sqlite_sequence WHERE name<>'trip_posts'"
    );
    for (const key of keys) {
      const file = join(root, "journal", "media", digest(key));
      api.get(prefix + key, file);
      const bytes = await readFile(file);
      const expected = key.split("/").at(-1);
      if (!bytes.length || (/^[0-9a-f]{64}$/.test(expected) && digest(bytes) !== expected))
        throw Error("快照與語音內容不一致，請重試備份。");
    }
    db.close();
    db = null;
    const packed = join(temp, "complete.roam.enc");
    await exportBackup(root, createWriteStream(packed, { flags: "wx", mode: 0o600 }), passphrase);
    await link(packed, path); // Publish only the complete file, and never replace another backup.
    console.log("整站備份完成，已包含 " + keys.length + " 個語音檔。");
  } finally {
    db?.close();
    await rm(temp, { recursive: true, force: true });
  }
}

function emptyGuard(names) {
  return [...names, "cloud_media", "owner_setup"]
    .map((name) => "NOT EXISTS(SELECT 1 FROM " + quoted(name) + " LIMIT 1)")
    .join(" AND ");
}
function literal(value) {
  if (value === null) return "NULL";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string") return "CAST(X'" + Buffer.from(value).toString("hex") + "' AS TEXT)";
  throw Error("資料庫欄位格式不相容。");
}
// D1 limits the size of a SQL statement. Append large text fields in bounded statements,
// preserving UTF-8 code points and NULLs even for trips larger than one megabyte.
function* sqlForRestore(db, names, guard, prefix) {
  yield "CREATE TABLE roam_restore_check (empty INTEGER CHECK(empty=1));\n";
  yield "INSERT INTO roam_restore_check SELECT CASE WHEN " + guard + " THEN 1 ELSE 0 END;\n";
  for (const name of names) {
    for (const row of db
      .prepare("SELECT rowid AS _rowid_,* FROM " + quoted(name) + " ORDER BY rowid")
      .iterate()) {
      const { _rowid_: rowId, ...fields } = row;
      const cols = Object.keys(fields);
      const large = cols.filter((c) => typeof fields[c] === "string" && Buffer.byteLength(fields[c]) > 2048);
      const values = cols.map((c) => (large.includes(c) ? "''" : literal(fields[c])));
      yield "INSERT INTO " +
        quoted(name) +
        "(rowid," +
        cols.map(quoted).join(",") +
        ") VALUES(" +
        [rowId, ...values].join(",") +
        ");\n";
      for (const col of large) {
        const field = quoted(col);
        const append = (chunk) =>
          "UPDATE " +
          quoted(name) +
          " SET " +
          field +
          "=" +
          field +
          "||" +
          literal(chunk) +
          " WHERE rowid=" +
          rowId +
          ";\n";
        const s = fields[col];
        let i = 0;
        while (i < s.length) {
          let end = Math.min(i + 5000, s.length);
          if (end < s.length && s.charCodeAt(end - 1) >= 0xd800 && s.charCodeAt(end - 1) <= 0xdbff) end--;
          yield append(s.slice(i, end));
          i = end;
        }
      }
    }
  }
  const seq = db.prepare("SELECT seq FROM sqlite_sequence WHERE name='trip_posts'").get()?.seq || 0;
  if (seq) {
    yield "DELETE FROM sqlite_sequence WHERE name='trip_posts';\n";
    yield "INSERT INTO sqlite_sequence(name,seq) VALUES('trip_posts'," + Number(seq) + ");\n";
  }
  yield "INSERT INTO cloud_media(slot,prefix) VALUES(1," + literal(prefix) + ");\n";
  yield "DROP TABLE roam_restore_check;\n";
}
async function restore(api, path) {
  const temp = await mkdtemp(join(tmpdir(), "roam-cloud-restore-"));
  let db;
  try {
    const root = join(temp, "site");
    await mkdir(root);
    // Verify the portable archive and all its voice checksums before touching the target.
    const hash = createHash("sha256");
    async function* archiveBytes() {
      for await (const chunk of createReadStream(path)) {
        hash.update(chunk);
        yield chunk;
      }
    }
    await importBackup(root, Readable.from(archiveBytes()), { allowLegacy: path.endsWith(".roam.gz") });
    db = openDatabase(root);
    const keys = audioKeys(db, api);
    const names = tables(db),
      guard = emptyGuard(names);
    matchVersions(
      localVersions(db),
      api.query("SELECT name FROM d1_migrations ORDER BY id").map((row) => row.name)
    );
    if (!api.query("SELECT (" + guard + ") AS empty")[0]?.empty)
      throw Error("目標站已使用。請還原至已完成遷移、尚未設定站主的全新站台。");
    const prefix = keys.length ? "restored/" + hash.digest("hex") + "/" : "";
    for (const key of keys) {
      const file = join(root, "journal", "media", digest(key));
      api.put(prefix + key, file);
      const verify = join(temp, "verify.wav");
      api.get(prefix + key, verify);
      if (digest(await readFile(verify)) !== digest(await readFile(file))) throw Error("還原語音校驗失敗。");
    }
    const sql = join(temp, "restore.sql");
    await pipeline(
      Readable.from(sqlForRestore(db, names, guard, prefix)),
      createWriteStream(sql, { flags: "wx", mode: 0o600 })
    );
    // D1 file imports roll back on error. Publish the staged R2 prefix in the same import.
    api.importData(sql);
    console.log("整站還原完成。請以原站主帳號登入並檢查旅程與語音。");
  } finally {
    db?.close();
    await rm(temp, { recursive: true, force: true });
  }
}

process.umask(0o077);
try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      local: { type: "boolean" },
      remote: { type: "boolean" },
      config: { type: "string", default: "wrangler.json" }
    }
  });
  const [action, file] = positionals;
  if (
    positionals.length !== 2 ||
    !["backup", "restore"].includes(action) ||
    !!values.local === !!values.remote ||
    !(file.endsWith(".roam.enc") || (action === "restore" && file.endsWith(".roam.gz")))
  ) {
    throw Error(
      "用法：node cloudflare/backup.mjs backup|restore 檔名.roam.enc --remote 或 --local。還原亦支援舊版 .roam.gz，可另指定 --config 本站設定檔。"
    );
  }
  const api = cloud(resolve(values.config), values.remote);
  if (action === "backup") await backup(api, resolve(file));
  else await restore(api, resolve(file));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
