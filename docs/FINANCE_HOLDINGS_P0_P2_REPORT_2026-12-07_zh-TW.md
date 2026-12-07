# 立之理財管家｜持股管理 P0～P2 工作紀錄（2026-12-07）

- 依據：「立之理財管家｜持股管理改善與整合設計計畫書 v0.1｜2026-12-07」
- 分支：`feat/finance-holdings-p0-p2`（自 `main` `2f50837`）
- 狀態標示：PASS（已實際檢查且有證據）／NOT_TESTED／BLOCKED
- 正式環境：本人於 2026-12-07 指示「全部上線」後執行，見下方「正式上線紀錄」。Site 發布與 Edge 旗標需本人操作。
- 工作台同步：本工作階段無法寫入私人工作台，**尚未同步**，需另行登錄。

## P0｜現況盤點（唯讀）

| 項目 | 結果 | 狀態 |
|---|---|---|
| GitHub Pages 部署 | run 47828742594 成功，線上載入 `app.js?v=98` | PASS |
| 正式 `lizhi_finance_holdings` | 0 列；RLS 開啟；policies：`holdings_allowlist`(RESTRICTIVE)、`insert_own`、`select_own`、`update_own`；authenticated 有 INSERT/SELECT/UPDATE，anon 無 | PASS |
| 其他理財資料 | `lizhi_finance_records` 185 列、`lizhi_finance_budgets` 4 列（未動） | PASS |
| Edge 版本 | `lizhi-finance-site-mcp` v19（12 檔與 repo `main` 一致）、`lizhi-finance-mcp` v19、`lizhi-finance-quotes` v1 | PASS |
| 原 Site 工具 | 15 項＝5 site＋2 cloud＋3 budget＋5 goals（goals 由 `LIZHI_FINANCE_GOALS_MCP_ENABLED` 開啟） | PASS（依 repo 與 Edge 程式碼；未在 ChatGPT 端重新列出） |
| 關鍵發現 | ChatGPT 私人 Site 走 `lizhi-finance-site-mcp`，原本**看不到持股**；持股工具只在 OAuth 外掛 | PASS |

## P1｜安全與同步修正

| 項目 | 實作 | 驗證 | 狀態 |
|---|---|---|---|
| 本機資料依帳號分區 | 每筆帶 `ownerId`；登出只看本機未歸屬資料；切換帳號看不到前一帳號 | P1-01 | PASS（單元） |
| 舊資料只在確認後歸入 | 「歸入我的帳號／暫不處理」；不自動指派 | P1-02 | PASS（單元） |
| 伺服器版本 CAS | insert 必須 version=1；update 必須 `.eq(version,base)` 且 version+1；觸發器強制 | P1-03、P1-05；隔離 SQL 腳本 | 單元 PASS；隔離 PostgreSQL **NOT_TESTED**（CI 尚未執行） |
| 衝突保留兩邊 | 本機與雲端版本並存，由本人選「用本機／用雲端」 | P1-04、P1-08 | PASS（單元） |
| 舊裝置不能復活已刪除資料 | 乾淨舊裝置接受刪除；有修改的舊裝置變衝突，雲端維持刪除 | P1-06；SQL 腳本 | 單元 PASS；SQL NOT_TESTED |
| 同步中身分改變即停止 | 每次網路步驟後重驗本人 | P1-07 | PASS（單元） |
| 手續費設定網頁＝MCP | 新表 `lizhi_finance_holdings_settings`（CAS），MCP 讀同一列 | P1-09、HMCP-05 | PASS（單元） |
| 正式表未升級時 | 自動退回「只存在本機」，資料不動 | P1-10 | PASS（單元） |
| 候選 SQL | `finance/holdings/sql/p1-holdings-versioning-candidate.sql`，純新增、可重跑 | P1-11 靜態檢查；`verification/p1-isolated-verify.sql` | 靜態 PASS；**正式套用 BLOCKED（待本人批准）** |

## P2｜持股功能補完與接入原 Site

| 項目 | 實作 | 驗證 | 狀態 |
|---|---|---|---|
| 證交稅類別 | 自動／股票 0.3%／ETF 0.1%／免徵；自動標示為「依代號推定」 | P2-01；瀏覽器實測（選「股票」後損益 +$1,246 與手算一致） | PASS |
| 缺報價不算 0 | 部分估值明確標示；合計只含有報價者 | P2-02、HMCP-06、HSITE-04 | PASS |
| 缺昨收 | 今日損益顯示「—」、MCP 回 `null` | P2-02、HMCP-06 | PASS |
| 報價分批 | Edge 每批 15 檔、失敗重試 1 次、失敗另列 `failed`；部分失敗不快取；瀏覽器每 30 檔一請求 | P2-03、P2-04 | PASS（單元） |
| MCP 報表 | 取消 30 檔上限；`quote_coverage`、`partial_valuation`、`fees.source`、`tax_class` | HMCP-05～07 | PASS（單元） |
| 原 Site 加 2 工具 | `finance_holdings`、`finance_stock_quotes`；唯讀、旗標 `LIZHI_FINANCE_HOLDINGS_MCP_ENABLED`（預設關）、每次核對本人 | HSITE-01～07：關閉時 15 項不變；開啟時 17 項且前 15 項逐字相同 | Edge 程式 PASS（單元）；**正式部署與 Site 發布 BLOCKED（待本人批准）**；交接文件 `finance/sites/finance-holdings-p2-site-handoff.md` |

## 順帶修正：理財頁面點擊回歸（已在 `main`／線上）

- 現象：在「即時持股」按「＋ 登錄持股」沒有反應。clean `main` 也可重現。
- 原因：Goals 修正（`8e67029`）讓頁面根元素帶 `data-finance-view`，通用點擊處理器把頁面內**任何**點擊都當成「切換頁籤」，重新繪製並清掉草稿。
- 修正：`finance/pages/home.js` 只把真正的導覽按鈕當切換（排除根元素）；新增 HLD-15。
- 驗證：本機預覽實際點擊、逐字輸入 0050／1000／90、選證交稅類別、儲存成功，再刪除該測試筆；PASS（本機，未登入）。線上修正需合併並部署後才生效。

## 測試總覽

- 全部 Node 測試：772 項，767 通過。5 項失敗與本次無關，clean `main` 同樣失敗：P6-T06（Cloudflare ignore 檢查）、`hew-cloud-hew` 4 項 worker 測試。
- 持股相關：holdings 15、holdings-mcp 8、holdings-p1 15、holdings-site 7，全部通過。
- Deno 型別檢查、隔離 PostgreSQL：已寫入 `.github/workflows/finance-holdings-checks.yml`，**NOT_TESTED**（需推送 PR 讓 CI 執行；不涉正式環境）。
- 以本人帳號登入的跨裝置同步：**NOT_TESTED**（需正式 SQL 先套用）。

## 上線順序（每步需本人批准）

1. 推 PR → CI 三個 job（node／deno／隔離 postgres）通過。
2. 正式套用候選 SQL，讀回欄位／觸發器／RLS。正式表目前 0 列，風險低。
3. 部署 Edge：`lizhi-finance-quotes`、`lizhi-finance-mcp`、`lizhi-finance-site-mcp`（旗標先關）。
4. 合併 `main` → Pages 部署網頁。**若網頁先於 SQL 上線**：持股同步會顯示「雲端持股表尚未升級」，只存本機，不會遺失資料。
5. 開啟 `LIZHI_FINANCE_HOLDINGS_MCP_ENABLED`，依交接文件更新原 Site 並在 ChatGPT 讀回。

## 正式上線紀錄（2026-12-07，本人指示「全部上線」）

| 步驟 | 證據 | 狀態 |
|---|---|---|
| 正式 SQL `supabase/migrations/20261207200000_lizhi_finance_holdings_v2.sql` | 讀回：holdings 有 `version`(預設 1)、`tax_category`(預設 `auto`)；兩個 guard 觸發器存在；settings 表 RLS 開、4 條 policy（allowlist RESTRICTIVE）；authenticated 只有 INSERT/SELECT/UPDATE。資料筆數不變：holdings 0、records 185、budgets 4 | PASS |
| Edge `lizhi-finance-quotes` | v2；未帶登入 POST → 401 | PASS |
| Edge `lizhi-finance-mcp`（OAuth 外掛） | v20；未帶登入 POST → 401 | PASS |
| Edge `lizhi-finance-site-mcp`（原 Site） | v20，入口 `lizhi-finance-site-mcp/index.ts`，含 `_shared/` 與 `lizhi-finance-quotes/quote-core.mjs`；無 bearer／錯 bearer → 401（模組載入成功） | PASS |
| 持股旗標 `LIZHI_FINANCE_HOLDINGS_MCP_ENABLED` | AI 無法設定 Edge secret | BLOCKED（需本人） |
| 原 Site 加 2 工具、ChatGPT 讀回 | AI 無法發布 Site | BLOCKED（需本人） |
| 以本人帳號跨裝置同步 | — | NOT_TESTED |

## 未完成／需要本人

- 合併 PR #123 → Pages 部署（見本次對話紀錄）。
- 設定 `LIZHI_FINANCE_HOLDINGS_MCP_ENABLED=true`、依交接文件更新原 Site 並在 ChatGPT 讀回。
- 工作台記錄：尚未同步。
- App 圖示變更（`index.html` 的 icon 行、`manifest.webmanifest`、`icons/`、`scripts/make-icons.ps1`、`docs/APP_ICON_2026-12-05_zh-TW.md`）維持未提交，未納入本次。
