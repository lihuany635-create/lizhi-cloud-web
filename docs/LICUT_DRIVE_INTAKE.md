# 立剪：沿用已連接的 Google Drive（候選）
只用經本人指定的 Drive 檔案。既有 ChatGPT Drive 連接器先查 metadata（ID、大小、MIME、修訂與校驗碼），再以非 base64 的 raw fetch 取得已授權原檔參照。該參照僅給同一個私有工作機，不可貼到聊天室、存成永久憑證或給 Site。Site 不承接 Drive OAuth。來源不移動、不改名、不調整共享範圍。

`stage-licut-drive.py` 從 stdin 接收官方 connector 回傳的 HTTPS file_uri 及 provider 的 size/SHA-256（或 MD5）；每批以 1 MiB 串流寫入只限本人工作目錄，核對長度與校驗碼。超過 600 MiB 拒絕；失敗刪除不完整輸出。成功後僅將本機相對路徑傳給已隔離的工作機，任務結束刪除暫存。不可手填非 connector URL；redirect 只能回受管的檔案網域。

`render-licut-drive.mjs` 使用相同原生引擎，透過私有 loopback single-range 供應影片，不在瀏覽器整檔建立 Blob。此候選實測讀取一個既有本人授權範圍內的小型 Drive 參考圖（原檔讀回校驗相同、暫存清除），並用本機 432 MiB 合成 MP4 驗證 Range/預覽/輸出。兩個測試互不等同：尚未以同一個 400+ MB 的 Drive 原檔驗收從下載一路到匯出。合成原片有較大的標準 MP4 padding，測試讀取方式，不代表長片渲染效能。正式版仍需 sandboxed 工作機和既有 MCP 的佇列/成品管線。詳見 LICUT_CLOUD_RENDER.md。
