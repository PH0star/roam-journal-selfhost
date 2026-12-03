// Only an operator with write access to this installation's D1 console can authorize this challenge.
export async function ownerApproval(mode) {
  if (!["setup", "recover"].includes(mode)) throw Error("無效的站主操作。");
  const hex = (bytes) => Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  const code = hex(crypto.getRandomValues(new Uint8Array(32)));
  const bytes = new TextEncoder().encode(mode + ":" + code);
  const hash = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  const guard = mode === "setup" ? "NOT EXISTS" : "EXISTS";
  const sql =
    "INSERT OR REPLACE INTO owner_setup(slot,digest,expires) SELECT 1,'" +
    hash +
    "',(unixepoch()+900)*1000 WHERE " +
    guard +
    " (SELECT 1 FROM system_admin WHERE slot=1);";
  return { code, sql };
}
