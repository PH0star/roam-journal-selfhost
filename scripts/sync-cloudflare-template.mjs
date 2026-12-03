import { execFileSync } from "node:child_process";
import { chmod, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Deploy to Cloudflare copies this subdirectory as the owner's whole repository.
const root = fileURLToPath(new URL("../", import.meta.url));
const template = "install/no-voice/";
const write = process.argv[2] === "--write";
if (!write && process.argv[2] !== "--check") throw Error("請指定 --write 或 --check。");
const tracked = (...paths) => execFileSync("git", ["ls-files", "-z", "--", ...paths], {
  cwd: root, encoding: "utf8"
}).split("\0").filter(Boolean);
const sources = tracked(
  "public", "lib", "drizzle", "server", "cloudflare", "tests", "docs",
  "scripts/*.sh", "scripts/check-publication.mjs", "package.json", "package-lock.json", "wrangler.json",
  "README.md", ".gitignore", ".gitleaks.toml", ".githooks/pre-commit", ".github/workflows",
  "Dockerfile", ".dockerignore", "compose.yaml", "compose.https.yaml", "Caddyfile", "docker.env.example"
);
const config = JSON.parse(await readFile(join(root, "wrangler.json")));
if (config.d1_databases?.length !== 1 || config.d1_databases[0].database_id !== "00000000-0000-0000-0000-000000000000"
  || !config.r2_buckets?.some(item => item.binding === "VOICE"))
  throw Error("範本只能從使用全零 D1 ID 和 VOICE 綁定的公開來源產生。");
const expected = new Set(sources.map(path => template + path));
for (const path of tracked(template)) if (!expected.has(path)) throw Error("範本有額外追蹤的檔案：" + path);

for (const path of sources) {
  const source = join(root, path);
  const destination = join(root, template, path);
  let content = await readFile(source);
  if (path === "wrangler.json" || path === "package.json") {
    const json = JSON.parse(content);
    if (path === "wrangler.json") delete json.r2_buckets;
    else delete json.cloudflare.bindings.VOICE;
    content = Buffer.from(JSON.stringify(json, null, 2) + "\n");
  }
  const mode = (await stat(source)).mode & 0o777;
  if (write) {
    await mkdir(dirname(destination), {recursive:true});
    await writeFile(destination, content);
    await chmod(destination, mode);
  } else if (!(await readFile(destination)).equals(content) || ((await stat(destination)).mode & 0o111) !== (mode & 0o111)) {
    throw Error("請重新同步無語音範本：" + path);
  }
}
console.log((write ? "已同步" : "已核對") + "無語音範本的 " + sources.length + " 個檔案。");
