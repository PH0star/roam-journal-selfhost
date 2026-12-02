import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const migrations = fileURLToPath(new URL("../drizzle/", import.meta.url));
export const dataRoot = () => resolve(process.env.DATA_DIR || "data");
export const digest = value => createHash("sha256").update(value).digest("hex");

export function transaction(sql, work) {
  sql.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    sql.exec("COMMIT");
    return result;
  } catch (error) {
    sql.exec("ROLLBACK");
    throw error;
  }
}

// A second server or an offline backup cannot change files during maintenance.
// SQLite releases its OS lock when a process crashes.
export function lockInstance(root) {
  mkdirSync(root, {recursive: true, mode: 0o700});
  const lock = new DatabaseSync(join(root, ".instance-lock.sqlite"));
  try {
    lock.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE");
  } catch {
    lock.close();
    throw Error("此資料區正在使用。備份或還原前請先停止旅途手帳服務。");
  }
  return lock;
}

export function openDatabase(root, {migrate = false} = {}) {
  const dir = join(root, "journal");
  if (migrate) mkdirSync(join(dir, "media"), {recursive: true, mode: 0o700});
  const filename = join(dir, "roam.sqlite");
  const sql = new DatabaseSync(filename);
  try {
    sql.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON");
    if (migrate) {
      chmodSync(filename, 0o600);
      sql.exec("PRAGMA journal_mode=WAL");
      sql.exec("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL)");
      const files = readdirSync(migrations).filter(name => /^\d{4}_.+\.sql$/.test(name)).sort();
      transaction(sql, () => {
        const applied = sql.prepare("SELECT name,checksum FROM schema_migrations ORDER BY name").all();
        for (const [i, row] of applied.entries()) {
          if (files[i] !== row.name || row.checksum !== digest(readFileSync(join(migrations, row.name)))) {
            throw Error("資料庫版本或遷移檔案與程式不相容");
          }
        }
        for (const name of files.slice(applied.length)) {
          const source = readFileSync(join(migrations, name), "utf8");
          sql.exec(source);
          sql.prepare("INSERT INTO schema_migrations VALUES (?,?)").run(name, digest(source));
        }
      });
    }
    return sql;
  } catch (error) {
    sql.close();
    throw error;
  }
}

export function journalDatabase(sql) {
  return {
    prepare(source) {
      const statement = sql.prepare(source);
      return {
        bind(...args) {
          return {
            first: () => statement.get(...args) ?? null,
            all: () => ({results: statement.all(...args)}),
            run: () => ({meta: {changes: Number(statement.run(...args).changes)}})
          };
        }
      };
    },
    batch(statements) {
      return transaction(sql, () => statements.map(statement => statement.run()));
    }
  };
}

export function voiceStore(root) {
  const folder = join(root, "journal", "media");
  const pathFor = key => join(folder, digest(key));
  return {
    async put(key, body) {
      await mkdir(folder, {recursive: true, mode: 0o700});
      const temp = join(folder, "." + randomUUID() + ".tmp");
      try {
        await writeFile(temp, body, {mode: 0o600, flag: "wx"});
        await rename(temp, pathFor(key));
      } finally {
        await rm(temp, {force: true});
      }
    },
    async get(key) {
      try {
        return {body: await readFile(pathFor(key))};
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },
    async delete(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        await rm(pathFor(key), {force: true});
      }
    }
  };
}
