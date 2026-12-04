# <img src="public/favicon.svg" width="40" height="40" alt=""> 自遊行 FREEWAY · 自架版

用自己的網址管理行程、旅費、旅伴和留言。每位站主獨立安裝，旅伴用該站的邀請連結加入。手機可將網站安裝成 PWA。

## 選擇 Cloudflare 部署方式

| 快捷入口 | 什麼時候選 | 部署環境 | 完成後 |
|---|---|---|---|
| **[無語音安裝][quiet]**<br>[![將無語音版部署到 Cloudflare][badge]][quiet] | 第一次建站，想先用行程、分帳、文字留言和會合 | 自己的 GitHub、Cloudflare 帳號，Workers + D1。免啟用 R2 | 取得新網址與空資料庫，可直接邀請旅伴 |
| **[升級語音傳送](docs/upgrade-voice.md)**<br>[開啟 Cloudflare R2][r2] | 已有無語音站，想讓同一批旅伴開始錄音 | 原站的管理權、原 GitHub 儲存庫，以及同帳號內的私有 R2 儲存桶 | 沿用原網址、D1、帳號、旅程及邀請連結，新增錄音與播放 |
| **[完整系統安裝][full]**<br>[![將完整版部署到 Cloudflare][badge]][full] | 建立新站，從第一天就需要語音 | 自己的 GitHub、Cloudflare 帳號，Workers + D1 + 已啟用 R2 的帳號 | 取得新網址、空資料庫和獨立的私有錄音空間 |

[quiet]: https://deploy.workers.cloudflare.com/?url=https://github.com/PH0star/roam-journal-selfhost/tree/main/install/no-voice
[full]: https://deploy.workers.cloudflare.com/?url=https://github.com/PH0star/roam-journal-selfhost
[badge]: https://deploy.workers.cloudflare.com/button
[r2]: https://dash.cloudflare.com/?to=/:account/r2/overview

**兩種新站都可以用瀏覽器完成部署。** Workers 提供網站與 API，D1 的 `DB` 綁定保存旅程、帳號、文字留言與會合約定。啟用語音後，錄音檔存放在私有 R2 的 `VOICE` 綁定。旅伴用支援麥克風的瀏覽器開啟本站 HTTPS 網址並允許錄音即可使用。

無語音版只使用 Workers 和 D1，各服務依帳號方案與額度運作。語音版需要站主自行完成 R2 訂閱，R2 含每月免費用量，超過適用額度會依用量計費。[Workers 限制](https://developers.cloudflare.com/workers/platform/limits/) · [D1 方案與用量](https://developers.cloudflare.com/d1/platform/pricing/) · [R2 啟用說明](https://developers.cloudflare.com/r2/get-started/) · [R2 費用](https://developers.cloudflare.com/r2/pricing/)

### 新站首次安裝

1. 在上表點選 **無語音安裝** 或 **完整系統安裝**。完整版先在自己的 Cloudflare 帳號啟用 R2。
2. 登入 Cloudflare 並連接 GitHub，選擇要建立在自己名下的儲存庫。為本站指定新的 Worker 與 D1 名稱，完整版另需指定私有 R2 儲存桶。部署指令使用 `npm run deploy`，會先建立空資料表，再發布網站。[Cloudflare 部署按鈕說明](https://developers.cloudflare.com/workers/platform/deploy-buttons/)
3. 開啟部署結果中的 **`https://…workers.dev`** 網址，按 **設定本站**。複製畫面上的 D1 授權指令，到自己的 Cloudflare 控制台 **D1 → 本站資料庫 → Console** 執行。回到同一分頁，自訂站主帳號及至少 12 字元的密碼，按 **完成設定**。授權碼限用一次，執行後 15 分鐘內有效。
4. 建立第一趟旅程，在 **分享旅程** 選擇旅伴角色並傳送邀請連結。使用自訂網域的站主可在 Worker 的 **Settings → Domains & Routes** 綁定網域，再從該網址分享。

**已有無語音站**可在原站以站主身分開啟 **帳號與登出 → 升級語音傳送**。從這裡連到自己的 GitHub 升級流程，合併設定並等候原 Worker 部署完成，即可回到原旅程錄音。[既有站升級步驟](docs/upgrade-voice.md)

**Docker／VPS／NAS** 可用 Docker Engine 或 Docker Desktop 搭配 Compose v2 安裝。SQLite 與錄音都存在主機持久卷宗，無須 Cloudflare 帳號或 R2。對外提供錄音時請設定 HTTPS。[在電腦上試用](#在電腦上試用)

站主設定與登入使用和 Docker 相同的 scrypt 密碼雜湊。Workers Free 有每次請求的 CPU 時間限制。若收到 Cloudflare 1102，可在 Workers Metrics 查看 CPU 用量並確認本站的方案額度。[Workers 執行限制](https://developers.cloudflare.com/workers/platform/limits/)

### Cloudflare 資料管理、備份與更新

在 Cloudflare 控制台開啟本站 **D1** 可查閱資料表，已啟用語音的站主可在本站 **R2** 管理錄音。忘記站主密碼時，在該站的帳號頁選 **站主重設密碼**，使用同一個 D1 Console 授權流程。重設後原站主的舊登入狀態會失效。

整站備份使用 Node.js 24.14 以上版本。在個人電腦下載**部署按鈕建立在你名下的儲存庫**並進入目錄，其中的 `wrangler.json` 應列出本站實際的 D1 ID，啟用語音時還須有正確的 R2 名稱。先依下節建立自己的備份密碼檔，設定 ROAM_BACKUP_PASSPHRASE_FILE，再安裝工具並授權自己的 Cloudflare 帳號。

```sh
npm ci
npx wrangler login
mkdir -p "$HOME/roam-backups"
npm run cf:backup -- "$HOME/roam-backups/first-trip.roam.enc" --remote
```

無語音站可直接備份及還原 D1。若備份中已有錄音，還原目標需要可用的私有 R2。缺少綁定時，工具會在寫入前停止。來源站已有錄音卻失去綁定時，請重新接回原儲存桶，再做整站備份。

備份檔可在 Docker 與 Cloudflare 之間還原，包含旅程、旅費、成員、帳號密碼雜湊、邀請、互動及已送出的語音。登入憑證與一次性設定碼在還原後失效。請將備份存放在站主的私人空間。D1 建立快照時會短暫暫停查詢，若期間有人移除備份需要的語音，指令會回報失敗，可重跑備份。[D1 匯出說明](https://developers.cloudflare.com/d1/best-practices/import-export-data/)

要還原到 Cloudflare，先用部署按鈕建立**另一個全新站台**，停在首次設定站主的畫面。在新站的個人儲存庫目錄執行下列指令，將路徑換成私存的備份檔。工具會逐一回讀並校驗 R2 語音，最後才將整批資料匯入 D1。完成後直接以備份裡的原站主帳密登入。

```sh
npm ci
npm run cf:restore -- /path/to/first-trip.roam.enc --remote
```

工具會拒絕覆蓋已有站主或旅程的站台。還原中斷時，可用同一個檔案重試。已上傳的語音位於該備份專屬的 R2 目錄，成功匯入前不會提供給旅伴。換網址後請從新站重新分享邀請。更新程式時，將新版變更合併到站主自己的儲存庫，保留該站的資源名稱與 ID，再執行 `npm run deploy` 或透過該站的 Workers Builds 發布。

### 建立本站的備份密碼

Docker 與 Cloudflare 共用加密格式。首次備份前，可在 macOS、Linux、WSL 或 Git Bash 執行下列指令。密碼檔放在專案之外，建立指令會拒絕覆寫同名檔案。每次開新終端機時，再執行 `export ROAM_BACKUP_PASSPHRASE_FILE=…` 那行即可。

```sh
mkdir -p "$HOME/.config/roam-journal"
export ROAM_BACKUP_PASSPHRASE_FILE="$HOME/.config/roam-journal/backup-passphrase.txt"
node -e 'require("node:fs").writeFileSync(process.env.ROAM_BACKUP_PASSPHRASE_FILE,require("node:crypto").randomBytes(32).toString("base64"),{flag:"wx",mode:0o600})'
```

也可自行建立 UTF-8 純文字檔，保存至少 12 字元的一行密碼。請在自己的密碼管理器另存一份。每個新 `.roam.enc` 都使用獨立隨機鹽與 nonce，以 scrypt 衍生金鑰、AES-256-GCM 加密並驗證整份備份。還原時需要備份當時的密碼，遺失後無法從站主帳號找回。舊版 `.roam.gz` 可直接還原，仍須私密保管。

### 在本機驗證 Cloudflare 範本

```sh
npm ci
npm run cf:dev
npm run test:cloudflare
```

`cf:dev` 依目前範本使用本機的 D1，啟用語音時另用本機模擬 R2。測試會另建隔離資料區，驗證無語音空庫、首次站主設定、原站升級、站際隔離、邀請權限，以及含錄音與無錄音的大旅程加密備份還原。使用指令測試整站備份時，以 `--local` 選擇本機資料。

## 在電腦上試用

準備 Docker Engine 或 Docker Desktop 與 Docker Compose v2。有 Git 可執行下列指令，也可以從 GitHub 的 **Code → Download ZIP** 下載，解壓後在含有 `compose.yaml` 的目錄開啟終端機。

```sh
git clone https://github.com/PH0star/roam-journal-selfhost.git
cd roam-journal-selfhost
docker compose up -d --build
docker compose exec app node server/manage.mjs setup-code
```

打開 [本機自遊行](http://localhost:8080)，選 **設定本站**。輸入終端機顯示的設定碼，自訂帳號與至少 12 個字元的密碼。設定碼限用一次，15 分鐘內有效。完成後選 **新增旅程**，輸入行程名稱、日期及你的旅伴暱稱。

本機預設只接受這台電腦的連線。要從其他手機使用或把邀請發給朋友，請先設定對外網址，再產生邀請。

## 使用自己的 HTTPS 網址

### VPS 或有對外網路的 NAS

1. 將自己的網域指向主機。讓外部能以 TCP 連接 80 和 443 連接埠，家用主機視網路配置設定轉送。
2. 複製 `docker.env.example` 為 `.env`，新增一行 `JOURNAL_DOMAIN=你的實際網域`。例如 `JOURNAL_DOMAIN=travel.example.com`。Caddy 範本會由這個值設定應用程式的對外網址。
3. 在專案目錄啟動網站與 HTTPS 代理。

```sh
docker compose -f compose.yaml -f compose.https.yaml up -d --build
```

從 `https://你的實際網域` 開啟。第一次安裝依前節取得站主設定碼。Caddy 會處理適用網域的憑證申請和續期。使用這個配置時，之後的整站更新也請帶上兩個 Compose 檔名。[Caddy 自動 HTTPS 文件](https://caddyserver.com/docs/automatic-https)

### 已有反向代理的 NAS 或主機

在 `.env` 設 `PUBLIC_ORIGIN=https://你的實際網域`，用 `docker compose up -d --build` 啟動。讓既有代理把該 HTTPS 網域的根路徑 `/` 轉送到主機 `127.0.0.1:8080`，並保留原本的 `Host` 標頭。`HOST_PORT` 可調整主機端連接埠。若代理本身也在容器裡，請讓兩個服務加入同一個 Docker 網路，並以上游服務名稱和 8080 連接埠轉送。每一套安裝使用獨立網域或子網域。手機麥克風、定位和 Service Worker 需要安全連線。[瀏覽器安全連線說明](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts/features_restricted_to_secure_contexts)

### 背景定位與存取紀錄

手機 OwnTracks 的 HTTP 模式使用本站固定的 `/api/tracker` HTTPS 網址、帳號 `roam` 與旅伴在「我的位置分享」產生的七天專用密碼。將密碼填入 App 的 HTTP 密碼欄。按「重設定位密碼」或停用背景定位，就會撤銷先前的憑證。升級前已發出的舊網址可用至原到期日，提前重設後請更新手機設定。[OwnTracks HTTP 說明](https://owntracks.org/booklet/tech/http/)

Caddy 範本排除新舊定位端點的存取紀錄。Cloudflare 範本關閉 Worker invocation logs 與 traces。若使用額外的 CDN、WAF、NAS 或 NGINX 日誌，請在各層排除定位端點，避免記錄 Authorization 標頭或含座標的請求本文。NGINX 可在 `http` 區塊定義下列條件，並在本站 `server` 的存取紀錄套用它。[Caddy 日誌排除說明](https://caddyserver.com/docs/caddyfile/directives/log_skip)

```nginx
map $uri $journal_access_log {
    default 1;
    ~^/api/tracker(?:/|$) 0;
}
# 放在本站 server 的 access_log 設定
# access_log /var/log/nginx/roam-access.log combined if=$journal_access_log;
```

## 邀請旅伴與跨裝置使用

| 使用者 | 使用方式 |
|---|---|
| 站主 | 管理本站旅程、防刪鎖與精選景點，使用本站帳號在不同裝置登入。 |
| 建立者 | 建立或複製旅程，管理該趟行程與邀請。 |
| 可編輯旅伴 | 編排行程、管理互動與旅費。持有效編輯授權者也可建立自己的旅程。 |
| 互動旅伴 | 留言、傳語音、分享位置、完成自己的籌備與登記自己的墊款。 |
| 唯讀訪客 | 查看受邀旅程。 |

新邀請預設為**唯讀訪客**。旅程建立者可在 **分享旅程** 主動改選互動旅伴或可編輯旅伴，再傳送該站產生的連結。已發出的邀請沿用原權限。邀請有效七天，可提前撤銷。旅伴可直接用目前瀏覽器加入，或在邀請畫面選 **使用本站帳號加入 → 使用邀請建立帳號**，之後換手機即可用同一帳號登入。已用匿名身分加入的旅伴若需改用帳號，請建立者發出指定原旅伴名單的邀請，以接續原有墊款與任務。各站的帳號與邀請獨立運作。

旅程開啟後，離線時可暫存支援的行程編輯，恢復連線後送出。匿名旅伴可在曾經開啟的裝置離線重開最近核驗的旅程。帳號冷啟動、初次加入、語音傳送與播放及即時定位需連線。

在共用電腦，離開前到 **本站帳號 → 共用裝置與隱私 → 同步後清除此裝置資料**。關閉本站其他旅程分頁或 PWA，保持連線。工具依序送出本機待同步編輯，完成後登出，清除這個瀏覽器的本站快照、佇列與匿名身分。若有衝突、失去權限、其他帳號尚待同步或連線中斷，會保留裝置資料並告知原因。匿名旅伴清除後需要邀請連結才能重新加入。個人裝置可使用「登出並保留離線資料」。

## 資料放在哪裡

| 位置 | 內容 |
|---|---|
| Docker 專案的 `journal_data` 持久卷宗 | `journal/roam.sqlite` 保存旅程、成員、登入帳號、邀請摘要、分帳與互動索引。`journal/media/` 保存私有錄音，播放時依旅程權限讀取。 |
| 使用者瀏覽器 | 這個網域的匿名裝置識別、已核驗快照、待同步編輯與 PWA 靜態快取。 |
| 外部地圖服務 | 地點搜尋使用 Nominatim，道路估算使用 OSRM，道路圖磚使用 OpenStreetMap。使用對應功能時會送出查詢字詞、座標或所需圖磚範圍。也可自行填寫座標與路程分鐘。 |

程式碼在 `public/`、`lib/` 和 `server/`，資料庫建置檔在 `drizzle/`。啟動時依順序套用尚未執行的 SQL，既有遷移會核對雜湊。主機需要支援 SQLite 鎖定的本機磁碟，每個資料區同時執行一個服務程序。要在同一主機架第二站，請使用另一組 Compose 專案名稱、網域及主機連接埠。

## 備份、還原與更新

在 macOS、Linux、WSL 或 Git Bash 的專案目錄執行下列指令。先依「建立本站的備份密碼」設定密碼檔。備份時服務會短暫停止，完成後回復原來的執行狀態。檔案寫入 `backups/`，可另存到只有站主能存取的位置。

```sh
sh scripts/backup.sh
```

加密備份封裝資料庫與語音，並保存語音檔的校驗碼。要還原時，在**全新資料區**執行下列指令。以下用另一個 Compose 專案和不同連接埠示範，請把檔名換成實際備份。

```sh
docker compose -p roam-restore build app
COMPOSE_PROJECT_NAME=roam-restore sh scripts/restore.sh backups/你的備份.roam.enc
HOST_PORT=8081 PUBLIC_ORIGIN=http://localhost:8081 docker compose -p roam-restore up -d
```

到 [還原測試站](http://localhost:8081) 用原本站帳號登入，檢查一趟行程、分帳與語音。還原會清除登入工作階段與一次性設定碼。若換了網域，重新產生分享網址，並視旅伴原身分重新發送對應名單的邀請。

更新時先備份，再取得新版並重新建置。保留同一個 Compose 專案名稱和持久卷宗。

```sh
git pull --ff-only
docker compose up -d --build
```

忘記站主密碼時，於主機執行 `docker compose exec app node server/manage.mjs reset-code`，在本站帳號頁選 **站主重設密碼**。完成後，先前的站主登入工作階段會失效。

## 用 Node.js 執行

安裝 Node.js 24.14 或更新版本即可直接執行，程式使用 Node.js 內建 HTTP 與 SQLite。下列指令在專案目錄執行。

```sh
node --test tests/*.test.mjs
node server/start.mjs
```

在另一個終端機執行 `node server/manage.mjs setup-code`。預設網址為 `http://localhost:8080`，資料在 `./data/`。`DATA_DIR`、`PORT`、`BIND_ADDRESS` 與 `PUBLIC_ORIGIN` 可透過執行環境設定。直接啟動 Node.js 要載入 `.env` 時，使用 `node --env-file=.env server/start.mjs`，管理指令也使用相同的環境設定。設定備份密碼檔、停止服務後，以 `umask 077` 設定私人檔案權限再執行 `node server/manage.mjs backup > journal.roam.enc`。還原時以空白的 `DATA_DIR` 執行 `node server/manage.mjs restore --encrypted < journal.roam.enc`。舊版 gzip 檔使用 `node server/manage.mjs restore < journal.roam.gz`。

## 提交公開版本前

維護者更新公開程式時，先將新增的來源檔加入 Git，再執行 `node scripts/sync-cloudflare-template.mjs --write`，同步可獨立部署的無語音範本。GitHub Actions 會核對兩份程式及部署設定。

開發者可安裝 Gitleaks 並在專案執行 `git config core.hooksPath .githooks`。提交時會檢查暫存區的檔案、常見憑證、旅程邀請與舊定位連結，攔下 SQL 資料匯出、SQLite、WAV、整站備份及常見金鑰檔。空庫遷移放在 `drizzle/NNNN_name.sql`。請在專案外保存站主密碼、實際邀請與備份材料。[Gitleaks](https://github.com/gitleaks/gitleaks)

GitHub Actions 會掃描已推送的提交歷史與 PR，並執行包含開發依賴的 npm audit。公開儲存庫收到直接推送時內容已可讀取，提交前請先在本機啟用上述檢查。

## 地圖資料

臺灣示意圖採內政部地形與海岸資料，原始來源與加工說明列在 `public/js/taiwan-map.js`。道路圖磚標示 © OpenStreetMap contributors。[政府資料開放授權條款](https://data.gov.tw/license) · [OpenStreetMap 著作權與授權](https://www.openstreetmap.org/copyright)
