# 升級語音傳送

這個入口適用於**已安裝自遊行的 Cloudflare 站主**。只要把一個私有 R2 儲存桶綁到原 Worker，原網址、D1、旅程和邀請連結就能繼續使用。升級時無須搬移資料或重新設定站主。

## 從原網站開始

1. 以站主帳號登入自己的自遊行網站，開啟 **帳號與登出 → 升級語音傳送**。也可以在原網址後加上 `/account#upgrade-voice`。
2. 按 **開啟 Cloudflare R2**，選擇與本站 Worker 相同的帳號。依畫面確認訂閱與計費條款後，選 **Create bucket** 建立本站專用的儲存桶，保留預設的私有存取。記下儲存桶名稱。如果只是把曾經使用的錄音空間接回網站，請選當時的原儲存桶。[開啟 R2 控制台](https://dash.cloudflare.com/?to=/:account/r2/overview) · [費用與免費額度](https://developers.cloudflare.com/r2/pricing/)
3. 回到原站，填入**當初部署時建立在自己名下的 GitHub 儲存庫網址**，按 **開啟本站的升級流程**。也可直接進入該儲存庫的 **Actions → 升級語音傳送 → Run workflow**。選擇連到原 Worker 的正式分支，輸入第 2 步的儲存桶名稱，按 **Run workflow**。需要該儲存庫的寫入權限。[GitHub 手動執行說明](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)
4. 開啟該次執行結果，在 **Summary** 按 **檢查並合併升級設定**。選 **Create pull request**，確認原 Worker 名稱和 D1 ID 與現站一致，也確認新增的 `VOICE` 指向剛才的儲存桶，再按 **Merge pull request**。若已綁定同一個桶，摘要會直接提示。
5. 到原 Worker 的 **Deployments** 確認這次更新成功，再從**原網址**開啟一趟旅程，進入 **旅伴互動 → 錄製語音**。允許瀏覽器使用麥克風，送出一則短留言並試播。原有的文字留言、旅費及會合約定都可繼續使用。

升級流程用 GitHub 的內建權限建立設定分支，部署則沿用原本連接的 Workers Builds。站主與旅伴均無須在網站內輸入 Cloudflare API 金鑰。R2 可保持私有，旅伴經本站的權限檢查取得錄音。[Workers Builds 設定](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)

## 找不到入口或部署遇到問題

| 遇到的情況 | 處理方式 |
|---|---|
| 網站帳號頁沒有升級入口 | 在 Cloudflare 版用站主帳號登入。若旅伴互動已顯示「錄製語音」，本站已啟用語音。舊版站請先合併 1.3.0 或更新的應用程式及工作流程，保留自己 `wrangler.json` 的 Worker 名稱、D1 ID、路由與原有綁定。 |
| GitHub 沒有 Run workflow | 確認進入自己的儲存庫，已啟用 Actions 且預設分支有 `.github/workflows/upgrade-voice.yml`。受組織政策限制時，可用下節的指令部署。 |
| 提示缺少本站實際 D1 ID | 在該 Worker 的 **Bindings** 核對 `DB` 對應的資料庫，使用部署時寫入實際 ID 的個人儲存庫。公開範本內的全零 ID 只供新站安裝。 |
| 已合併，原站仍顯示無語音 | 在原 Worker 的 **Settings → Build** 核對連接的儲存庫與正式分支。在 **Deployments** 查看最新部署結果，核對 `VOICE` 指向同帳號的私有桶。部署成功後重新整理原網站。 |
| 提示已綁定另一個 VOICE 儲存桶 | 核對並使用原桶名稱。更換儲存桶涉及既有錄音搬移，這個升級流程會在改寫綁定前停止。 |

如果自己的 GitHub 沒有開放 Actions，也可全程使用瀏覽器。先完成上方第 2 步，接著在**自己的部署儲存庫**編輯 `wrangler.json`。在頂層的 `"d1_databases"` 欄位之前加入下方這一行，把 `my-journal-voice` 換成剛建立的桶名。若檔案已列有 `r2_buckets`，請在既有陣列中加入 `VOICE` 項目。將變更合併到原正式分支，再依第 5 步確認部署。

```jsonc
"r2_buckets": [{"binding": "VOICE", "bucket_name": "my-journal-voice"}],
```

## 用本機指令升級

適用於可管理現有 Worker 和 R2 的站主。準備 Node.js 24.14 以上，在**自己部署用的儲存庫**中執行。先建立私有桶，再把下方的 `my-journal-voice` 換成它的實際名稱。

```sh
npm ci
npx wrangler login
npm run cf:enable-voice -- my-journal-voice
git diff -- wrangler.json
npm run deploy
```

將確認過的 `wrangler.json` 提交至自己儲存庫的正式分支，後續部署就會沿用這個桶。若該分支已連接自動部署，可直接提交、推送並等候 Workers Builds 完成。

## 備份與還原

無語音站可直接備份 D1 並還原至全新無語音站。含錄音的備份可還原到已綁定私有 R2 的空站，或還原至 Docker 的空資料卷。若目標 Cloudflare 站缺少 R2，工具會先停止，以免只還原旅程卻漏掉錄音。[整站加密備份與還原](../README.md#cloudflare-資料管理備份與更新)
