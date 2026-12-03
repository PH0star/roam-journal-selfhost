import { createCipheriv, createDecipheriv, randomBytes, scrypt } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { open, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

// V1 fixes the KDF parameters, a 16-byte salt, 12-byte nonce and trailing 16-byte GCM tag.
const magic = Buffer.from("ROAMENC1");
const headerSize = magic.length + 16 + 12;
const tagSize = 16;
const derive = promisify(scrypt);
export async function backupPassphrase() {
  const file = process.env.ROAM_BACKUP_PASSPHRASE_FILE;
  const value = file ? (await readFile(file, "utf8")).replace(/[\r\n]+$/, "") : process.env.ROAM_BACKUP_PASSPHRASE;
  if (!value || /[\r\n]/.test(value) || Array.from(value).length < 12 || Buffer.byteLength(value) > 1024)
    throw Error("請設定 ROAM_BACKUP_PASSPHRASE_FILE，使用至少 12 字元、最多 1024 位元組的備份密碼。");
  return value;
}
async function cipherFor(create, header, passphrase) {
  const key = await derive(passphrase, header.subarray(magic.length, magic.length + 16), 32,
    { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
  try {
    const cipher = create("aes-256-gcm", key, header.subarray(magic.length + 16), { authTagLength: tagSize });
    cipher.setAAD(header);
    return cipher;
  } finally {
    key.fill(0);
  }
}
export function encryptArchive(passphrase) {
  return async function* (source) {
    const header = Buffer.concat([magic, randomBytes(16), randomBytes(12)]);
    const cipher = await cipherFor(createCipheriv, header, passphrase);
    yield header;
    for await (const chunk of source) yield cipher.update(chunk);
    yield cipher.final();
    yield cipher.getAuthTag();
  };
}
export async function verifiedGzip(input, temp, { allowLegacy = true } = {}) {
  const raw = join(temp, "received");
  const privateFile = { flags: "wx", mode: 0o600 };
  await pipeline(input, createWriteStream(raw, privateFile));
  const file = await open(raw, "r");
  const header = Buffer.alloc(headerSize), tag = Buffer.alloc(tagSize);
  let size;
  try {
    size = (await file.stat()).size;
    const { bytesRead } = await file.read(header, 0, headerSize, 0);
    if (allowLegacy && bytesRead >= 2 && header[0] === 0x1f && header[1] === 0x8b) return raw;
    if (bytesRead !== headerSize || !header.subarray(0, magic.length).equals(magic) || size <= headerSize + tagSize)
      throw Error("加密備份格式無效或檔案不完整。");
    await file.read(tag, 0, tagSize, size - tagSize);
  } finally {
    await file.close();
  }
  const decipher = await cipherFor(createDecipheriv, header, await backupPassphrase());
  decipher.setAuthTag(tag);
  const gzip = join(temp, "verified.gz");
  try {
    // Decompressed SQLite only sees plaintext after the authentication tag is verified.
    await pipeline(createReadStream(raw, { start: headerSize, end: size - tagSize - 1 }), decipher,
      createWriteStream(gzip, privateFile));
  } catch(error) {
    if (error.code) throw error;
    throw Error("加密備份驗證失敗。請確認密碼與檔案完整性。");
  }
  return gzip;
}
