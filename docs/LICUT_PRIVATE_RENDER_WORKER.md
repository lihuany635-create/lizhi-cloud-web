# 立剪｜不經使用者裝置的私人匯出工作機

狀態：候選已實測。接受明確點選的 Google Drive 原始檔案參照和現有立剪時間軸。既有 ChatGPT Google Drive 授權讀取；不授予 Site Drive 權限，不同步資料夾，也不搬原檔。尚未以使用者同一支 400+ MB Drive 影片驗證整體流程，沒有對外宣稱 MCP 自動排隊與送檔已完成。

## 三層隔離與驗證
1. 檢查提供的 Drive file ID 與使用者的明確選取一致，必要的時間軸 media ID 必須逐一配對，不接受缺漏、意外追加檔或未指定網址。Google 參照只走 stdin，串流校驗大小、雜湊後留在 0700 暫存，任務結束清掉。
2. 工作機使用獨立 Linux user/network/PID/IPC namespaces、選定的唯讀檔案掛載與一個空白輸出目錄。Chrome 保持自己的沙盒，透過 CDP pipe，不開網路端口，不使用登入狀態。瀏覽器僅可見這次選定的素材、固定的立剪/React bundles、系統字型與程序庫；沒有 OAuth 憑證，不可重新抓素材。
3. 原生畫布確認影片與音訊完成、成品符合時間軸長度與解析度。輸出 H.264/AAC MP4 及 PNG，成功後才把兩份檔交回主程序，交付工具不會把原始素材傳出去。FFprobe 探測同樣在獨立網路/掛載環境執行。

## 驗收
- 432 MiB 合成 MP4 經 sandboxed Chrome + mount/network namespaces 成功輸出 320×180、24fps、2.208s 影片與預覽。
- 選取前檢查拒絕未授權、未使用、媒體 ID 不一致的資料；替代的測試下載器能跑到實際輸出並驗證暫存已刪除，該 fixture 不代表已從 Drive 下載。
- 檢測另見 scripts/stage-licut-drive.py 的已授權參考檔原始 bytes 校驗。大檔是帶 padding 的合成短片，不代表 432 MiB 對應的長片渲染時間已測。

## 給維護者
環境須 Linux、unshare、bubblewrap、Node 22+、含 H.264 的 Chromium、ffmpeg/ffprobe 與對應字型/LUT 策略。Chromium 不可傳 no-sandbox（含測試以外）。React 程式包和立剪原始 browser bundle 由程式內固定 SHA-256 驗證。試行仍限制單檔 600 MiB、整批 1200 MiB、120 秒、長邊 1080、60fps；遇到沒有二進位 LUT 的案子會明確拒絕。製品留在私人 output 目錄，需透過既有 Dot 私人交付與實際用戶選定的素材驗收，勿把簽章 URL 存進工作台、Log 或分享連結。

呼叫 scripts/render-selected-drive.py PROJECT BUNDLE RUNTIME CHROMIUM OUTPUT，從 stdin 接收：`selected_file_ids`（本次明確選過）、`sources`（每項包含 media_id、metadata/file_id/size/mime_type/sha256 或 md5，以及同一指定檔的 connector reference/drive_file_id/download_url/mime_type）、`settings`（fps、long_side、preview_time）。所有 fields 都是由可信連接器和本人選取資料組成，不接受使用者貼未知外部下載 URL 作 internal reference。
