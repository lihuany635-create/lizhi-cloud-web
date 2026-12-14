# 立剪｜雲端工作機上的原生影片匯出候選

**候選，不是目前 MCP 對外提供的匯出功能。** 已用合成素材跑過原生預覽畫面與 H.264/AAC MP4 檔案的讀回；尚未驗收真實長片、LUT 檔、全部音效和格式、VAD、語音對齊、素材進件、私有成品交付及工作佇列。

工作機：Node.js 22+、支援 WebCodecs/WebGL 的受控 Chromium、ffmpeg/ffprobe、繁體中文字型。行程預設要使用瀏覽器沙盒；合成素材測試才可顯式設定 `LICUT_TEST_SYNTHETIC_ONLY=1`，不可用於使用者原始媒體。請在獨立工作目錄放置與程式內雜湊一致的原始立剪 HTML 及 React 測試 runtime（React 19.2.6、ReactDOM 19.2.6、esbuild 0.28.0）。該版本使用部屬軟體的原生編碼、混音與畫布合成。

取得本人已批准的必需素材，在工作的私有資料夾準備既有立剪專案 JSON 及一份 manifest；路徑只接受同一資料夾內的已存在檔案。例：

```json
{"bundle":"index.html","runtime":"react-runtime.js","project":"project.json","media":{"m_demo":"test.webm"},"output":"export.mp4","preview":"preview.png","preview_time":0.5,"fps":24,"long_side":320}
```

```sh
CHROME_BIN=/path/to/chromium node scripts/render-licut-cloud.mjs job.json
```

這個候選限制 120 秒、1080 長邊、60 FPS、單素材 100 MiB／總 250 MiB。沒有把未提供的檔案當成功。LUT 檔未接時明確拒絕而非省略效果。會比對版長、影像 codec、解析度與音軌，將原生可能超出畫面的音軌裁到畫面的實際時長。以隨機路由、僅 localhost 供應授權檔案；不接第三方 URL、不用工作站登入、不回傳來源檔。連接正式管線前仍須真實工作機隔離測試及端對端驗收。
