import { randomBytes } from "node:crypto";
import { digest, transaction } from "./storage.mjs";

const owner = sql => sql.prepare("SELECT actor FROM system_admin WHERE slot=1").get();

export function issueOwnerCode(sql, recovery = false) {
  const code = randomBytes(32).toString("hex");
  transaction(sql, () => {
    if (Boolean(owner(sql)) !== recovery) throw Error(recovery ? "請先完成站主設定。" : "這個站已完成站主設定。");
    sql.prepare("INSERT OR REPLACE INTO owner_setup VALUES(1,?,?)")
      .run(digest((recovery ? "recover:" : "setup:") + code), Date.now() + 15 * 60000);
  });
  return code;
}
