# 旅途手帳 ROAM JOURNAL · 自架版

把旅途手帳安裝在自己的伺服器，再把旅程邀請連結交給旅伴。每一站擁有自己的 HTTPS 網址、站主、SQLite 資料庫與私有語音目錄。手機可安裝成 PWA。

可以規劃每日行程、拖曳景點並重算交通時間，記錄預算、墊款與分帳，也能和旅伴留言、錄音、約定會合及分享位置。新安裝的旅程清單是空的，探索頁的內建景點可用來規劃第一趟旅程。

## 在電腦上試用

準備 Docker Engine 或 Docker Desktop 與 Docker Compose v2。有 Git 可執行下列指令，也可以從 GitHub 的 **Code → Download ZIP** 下載，解壓後在含有 `compose.yaml` 的目錄開啟終端機。

```sh
git clone https://github.com/PH0star/roam-journal-selfhost.git
cd roam-journal-selfhost
docker compose up -d --build
docker compose exec app node server/manage.mjs setup-code
```

打開 [本機旅途手帳](http://localhost:8080)，選 **設定本站**。輸入終端機顯示的設定碼，自訂帳號與至少 12 個字元的密碼。設定碼限用一次，15 分鐘內有效。完成後選 **新增旅程**，輸入行程名稱、日期及你的旅伴暱稱。

本機預設只接受這台電腦的連線。要從其他手機使用或把邀請發給朋友，請先設定對外網址，再產生邀請。

## 使用自己的 HTTPS 網址

### VPS 或有對外網路的 NAS

1. 將自己的網域指向主機。讓外部能以 TCP 連接 80 和 443 連接埠，家用主機視網路配置設定轉送。
2. 複製 `.env.example` 為 `.env`，新增一行 `JOURNAL_DOMAIN=你的實際網域`。例如 `JOURNAL_DOMAIN=travel.example.com`。Caddy 範本會由這個值設定應用程式的對外網址。
3. 在專案目錄啟動網站與 HTTPS 代理。

```sh
docker compose -f compose.yaml -f compose.https.yaml up -d --build
```

從 `https://你的實際網域` 開啟。第一次安裝依前節取得站主設定碼。Caddy 會處理適用網域的憑證申請和續期。使用這個配置時，之後的整站更新也請帶上兩個 Compose 檔名。[Caddy 自動 HTTPS 文件](https://caddyserver.com/docs/automatic-https)

### 已有反向代理的 NAS 或主機

在 `.env` 設 `PUBLIC_ORIGIN=https://你的實際網域`，用 `docker compose up -d --build` 啟動。讓既有代理把該 HTTPS 網域的根路徑 `/` 轉送到主機 `127.0.0.1:8080`，並保留原本的 `Host` 標頭。`HOST_PORT` 可調整主機端連接埠。若代理本身也在容器裡，請讓兩個服務加入同一個 Docker 網路，並以上游服務名稱和 8080 連接埠轉送。每一套安裝使用獨立網域或子網域。手機麥克風、定位和 Service Worker 需要安全連線。[瀏覽器安全連線說明](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts/features_restricted_to_secure_contexts)

## 邀請旅伴與跨裝置使用

| 使用者 | 使用方式 |
|---|---|
| 站主 | 管理本站旅程、防刪鎖與精選景點，使用本站帳號在不同裝置登入。 |
| 建立者 | 建立或複製旅程，管理該趟行程與邀請。 |
| 可編輯旅伴 | 編排行程、管理互動與旅費。持有效編輯授權者也可建立自己的旅程。 |
| 互動旅伴 | 留言、傳語音、分享位置、完成自己的籌備與登記自己的墊款。 |
| 唯讀訪客 | 查看受邀旅程。 |

站主或旅程建立者從旅程裡的 **分享旅程** 選擇角色，再傳送該站產生的連結。邀請有效七天，可提前撤銷。旅伴可直接用目前瀏覽器加入，或在邀請畫面選 **使用本站帳號加入 → 使用邀請建立帳號**，之後換手機即可用同一帳號登入。已用匿名身分加入的旅伴若需改用帳號，請建立者發出指定原旅伴名單的邀請，以接續原有墊款與任務。各站的帳號與邀請獨立運作。

旅程開啟後，離線時可暫存支援的行程編輯，恢復連線後送出。匿名旅伴可在曾經開啟的裝置離線重開最近核驗的旅程。帳號冷啟動、初次加入、語音傳送與播放及即時定位需連線。

## 資料放在哪裡

| 位置 | 內容 |
|---|---|
| Docker 專案的 `journal_data` 持久卷宗 | `journal/roam.sqlite` 保存旅程、成員、登入帳號、邀請摘要、分帳與互動索引。`journal/media/` 保存私有錄音，播放時依旅程權限讀取。 |
| 使用者瀏覽器 | 這個網域的匿名裝置識別、已核驗快照、待同步編輯與 PWA 靜態快取。 |
| 外部地圖服務 | 地點搜尋使用 Nominatim，道路估算使用 OSRM，道路圖磚使用 OpenStreetMap。使用對應功能時會送出查詢字詞、座標或所需圖磚範圍。也可自行填寫座標與路程分鐘。 |

程式碼在 `public/`、`lib/` 和 `server/`，資料庫建置檔在 `drizzle/`。啟動時依順序套用尚未執行的 SQL，既有遷移會核對雜湊。主機需要支援 SQLite 鎖定的本機磁碟，每個資料區同時執行一個服務程序。要在同一主機架第二站，請使用另一組 Compose 專案名稱、網域及主機連接埠。

## 備份、還原與更新

在 macOS、Linux、WSL 或 Git Bash 的專案目錄執行下列指令。備份時服務會短暫停止，完成後回復原來的執行狀態。檔案寫入 `backups/`，可另存到只有站主能存取的位置。

```sh
sh scripts/backup.sh
```

備份封裝資料庫與語音，逐檔保存校驗碼。備份檔內含私人旅程與密碼雜湊，格式為壓縮 SQLite，請依主機環境設定檔案權限及加密保存。要還原時，在**全新資料區**執行下列指令。以下用另一個 Compose 專案和不同連接埠示範，請把檔名換成實際備份。

```sh
docker compose -p roam-restore build app
docker compose -p roam-restore run --rm --no-deps -T app node server/manage.mjs restore < backups/你的備份.roam.gz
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

在另一個終端機執行 `node server/manage.mjs setup-code`。預設網址為 `http://localhost:8080`，資料在 `./data/`。`DATA_DIR`、`PORT`、`BIND_ADDRESS` 與 `PUBLIC_ORIGIN` 可透過執行環境設定。直接啟動 Node.js 要載入 `.env` 時，使用 `node --env-file=.env server/start.mjs`，管理指令也使用相同的環境設定。服務停止時可執行 `node server/manage.mjs backup > journal.roam.gz`，再以空白的 `DATA_DIR` 執行 `node server/manage.mjs restore < journal.roam.gz`。

## 地圖資料

臺灣示意圖採內政部地形與海岸資料，原始來源與加工說明列在 `public/js/taiwan-map.js`。道路圖磚標示 © OpenStreetMap contributors。[政府資料開放授權條款](https://data.gov.tw/license) · [OpenStreetMap 著作權與授權](https://www.openstreetmap.org/copyright)
