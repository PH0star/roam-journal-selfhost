import { DatabaseSync } from "node:sqlite";
import { createGzip, createGunzip } from "node:zlib";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { join } from "node:path";
import { digest, lockInstance, openDatabase, transaction } from "./storage.mjs";

import { backupPassphrase, encryptArchive, verifiedGzip } from "./backup-crypto.mjs";

const format = "roam-journal-backup-1";
const mediaName = /^[0-9a-f]{64}$/;
function verifyDatabase(sql) {
  if (sql.prepare("PRAGMA integrity_check").get().integrity_check !== "ok") throw Error("SQLite 完整性檢查失敗。");
}
async function verifyVoices(sql, folder) {
  const active = sql.prepare("SELECT audio_key FROM trip_posts WHERE ready=1 AND kind='voice'").all();
  for (const {audio_key} of active) {
    if (!audio_key || !(await stat(join(folder, digest(audio_key)))).isFile()) throw Error("語音索引與附件不符。");
  }
}
function forgetSessions(sql) {
  sql.exec("DELETE FROM local_sessions; DELETE FROM owner_setup");
  if (sql.prepare("SELECT 1 FROM sqlite_schema WHERE name='auth_attempts'").get()) sql.exec("DELETE FROM auth_attempts");
}

export async function exportBackup(root, output, passphrase = undefined) {
  passphrase ??= await backupPassphrase();
  const lock = lockInstance(root);
  let temp, source, archive;
  try {
    if (!existsSync(join(root, "journal", "roam.sqlite"))) throw Error("尚未建立本站資料。");
    temp = await mkdtemp(join(root, ".export-"));
    const path = join(temp, "archive.sqlite");
    source = openDatabase(root);
    verifyDatabase(source);
    source.prepare("VACUUM INTO ?").run(path);
    source.close(); source = null;
    archive = new DatabaseSync(path);
    archive.exec("PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON");
    const media = join(root, "journal", "media");
    await verifyVoices(archive, media);
    transaction(archive, () => {
      forgetSessions(archive);
      archive.exec("CREATE TABLE _archive(format TEXT NOT NULL); CREATE TABLE _media(name TEXT PRIMARY KEY, checksum TEXT NOT NULL, bytes BLOB NOT NULL)");
      archive.prepare("INSERT INTO _archive VALUES (?)").run(format);
    });
    const insert = archive.prepare("INSERT INTO _media VALUES (?,?,?)");
    for (const name of await readdir(media)) {
      if (!mediaName.test(name)) continue;
      const bytes = await readFile(join(media, name));
      insert.run(name, digest(bytes), bytes);
    }
    archive.exec("VACUUM");
    verifyDatabase(archive);
    archive.close(); archive = null;
    await pipeline(createReadStream(path), createGzip(), encryptArchive(passphrase), output);
  } finally {
    source?.close(); archive?.close();
    if (temp) await rm(temp, {recursive: true, force: true});
    lock.close();
  }
}

export async function importBackup(root, input, options) {
  const lock = lockInstance(root);
  let temp, sql;
  try {
    const target = join(root, "journal");
    if (existsSync(target)) throw Error("目標資料區已有站台。請選擇全新的資料區還原。");
    temp = await mkdtemp(join(root, ".restore-"));
    const staged = join(temp, "journal");
    const folder = join(staged, "media");
    await mkdir(folder, {recursive: true, mode: 0o700});
    const path = join(staged, "roam.sqlite");
    const gzip = await verifiedGzip(input, temp, options);
    await pipeline(createReadStream(gzip), createGunzip(), createWriteStream(path, {flags: "wx", mode: 0o600}));
    sql = new DatabaseSync(path);
    sql.exec("PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON");
    verifyDatabase(sql);
    if (sql.prepare("SELECT format FROM _archive").get()?.format !== format) throw Error("備份格式不相容。");
    for (const {name, checksum, bytes} of sql.prepare("SELECT name,checksum,bytes FROM _media").iterate()) {
      if (!mediaName.test(name) || digest(bytes) !== checksum) throw Error("語音附件驗證失敗。");
      await writeFile(join(folder, name), bytes, {flag: "wx", mode: 0o600});
    }
    await verifyVoices(sql, folder);
    transaction(sql, () => {
      sql.exec("DROP TABLE _archive; DROP TABLE _media");
      forgetSessions(sql);
    });
    sql.exec("VACUUM");
    sql.close(); sql = null;
    sql = openDatabase(temp, {migrate: true});
    verifyDatabase(sql);
    sql.close(); sql = null;
    await rename(staged, target);
  } finally {
    sql?.close();
    if (temp) await rm(temp, {recursive: true, force: true});
    lock.close();
  }
}
