# 立之理財管家｜持股寫入候選驗證紀錄

日期：2026-12-07（Asia/Taipei）。使用者已確認三項持股寫入需求，僅準備候選，等待批准正式發布。

## 來源與狀態

- 基於 PR #123 的 b519f32，並納入其最新 774a11da63dc3c58215ef0dc681f90e107f7e5ca 遷移／正式部署紀錄。PR #123 在本次開發期間已由另一流程合併；寫入候選未加入該次合併，另置獨立 Draft PR，等待批准。候選 Commit 以包含本文件的 PR head 為準，避免在 commit 內自引用自己的 SHA。
- 原 Site 唯讀取得 v7、owner-only，source ab60bc52f5581d448882b13a4ec367413f75f117。已從真實來源產生完整 Worker 候選，沒有推送到 Sites repo／保存版本／部署。
- 原15工具與 P2兩項唯讀保留，追加 create/update/delete 三項。write 旗標未設定即 false。

## 20 項工具

| 工具 | 行為 |
|---|---|
| `finance_status` | 唯讀 |
| `finance_accounts` | 唯讀 |
| `finance_cards` | 唯讀 |
| `finance_month_summary` | 唯讀 |
| `finance_recent_transactions` | 唯讀 |
| `finance_references` | 唯讀 |
| `finance_create_transaction` | 依本人明確指令寫入；刪除僅軟刪除 |
| `finance_budget_summary` | 唯讀 |
| `finance_budget_categories` | 唯讀 |
| `finance_budget_set` | 依本人明確指令寫入；刪除僅軟刪除 |
| `finance_goals_month_report` | 唯讀 |
| `finance_goals_salary_get` | 唯讀 |
| `finance_goals_salary_set` | 依本人明確指令寫入；刪除僅軟刪除 |
| `finance_goals_goal_set` | 依本人明確指令寫入；刪除僅軟刪除 |
| `finance_goals_allocation_set` | 依本人明確指令寫入；刪除僅軟刪除 |
| `finance_holdings` | 唯讀 |
| `finance_stock_quotes` | 唯讀 |
| `finance_holding_create` | 依本人明確指令寫入；刪除僅軟刪除 |
| `finance_holding_update` | 依本人明確指令寫入；刪除僅軟刪除 |
| `finance_holding_delete` | 依本人明確指令寫入；刪除僅軟刪除 |

## 本機實際測試

- PASS：HOLDINGS_PGLITE_MODULE=/tmp/lizhi-holdings-pg/node_modules/@electric-sql/pglite/dist/index.js node --test tests/*.test.mjs finance/tests/*.test.mjs → 789/789，無 skipped。範圍是這兩組 .mjs 套件，並非所有檔案類型或正式端到端。
- PASS：一次性 PGlite 0.6.2（PostgreSQL WASM）執行 p3-isolated-verify.sql，包含 P1→P3、重複套用、RLS、allowlist、owner隔離、持久收據、payload重用拒絕、CAS、軟刪除、阻擋復活／硬刪除、原帳本摘要不變。輸出 HOLDINGS_P3_ISOLATED_VERIFY_PASS。
- PASS：同一隔離 SQL 引擎中實際串接 MCP executor 與兩個瀏覽器同步模組；ChatGPT新增→網頁拉取、網頁修改→MCP最新版、舊裝置衝突、私人備註不外送、軟刪後查詢消失。沒有連到正式 Supabase。
- PASS：原 Site 完整 Worker 顯示20項 schema，前15完全保留；新增5項 owner／Origin拒絕及單次 manual-redirect HTTPS POST 模擬通過。
- PASS：build-finance-holdings-site-candidate.mjs 建置只含 Worker 與原 hosting manifest，沒有上傳或發布；git diff --check、JS語法及 shell語法通過。
- 修正過程：整合測試初次誤用 store.get（不存在）已改為 list；資產 pin 的舊 cache/loader 斷言更新；最終回歸全部通過。不是隱藏失敗結果。

## CI 與正式未測界線

- CI：finance-holdings-checks.yml 對候選執行 Node、同一隔離 MCP/browser整合、Deno，以及 postgres:16 的 SQL＋兩個 psql client 同 request_id 並行；實際結果以精確候選 SHA 的 GitHub Actions 為準。
- NOT_TESTED：正式 SQL、Edge部署、旗標設定、Site發布、ChatGPT原生20工具、正式有效持股寫入、真實手機／第二帳號／撤權與真實跨裝置同步。這次沒有正式資料變更。
- 待獨立技術／安全複核；自測不能冒充第二位 AI 審查。

## 變更與回退

- SQL：finance/holdings/sql/p3-holdings-writes-candidate.sql；一張 append-only request receipt 表、一個 service-only RPC、原持股的 no-destroy trigger；不另建持股表或帳本。P1為先決條件。
- Edge：write-contract、write-edge、index/core、共用 report（ID/version/registered_name/tax_category）；原OAuth只讀權限不變。
- Site：finance/sites/holdings-p3-candidate/worker.mjs 與 hosting.json；原 /mcp、本人登入、Secrets、錯誤分類及頁面沿用。
- Web：持股頁可見且無編輯時每60秒安靜同步，非盤中仍同步；再次進入頁面也同步。背景、離線與編輯中會延後；不宣稱即時強制更新，不丟草稿。
- 先關閉 LIZHI_FINANCE_HOLDINGS_WRITES_ENABLED，再回退 Site／Edge；不刪持股或防重收據，保留版本與 tombstone。
- 詳細部署順序、限制與回退：finance/sites/finance-holdings-p3-site-handoff.md。

上游狀態補註：774a11d 的工作紀錄載明持股 v2 遷移已正式套用、三 Edge 更新（Site Edge v20）。這是上游既有發布紀錄，本次未重複套用或部署；本次三項寫入、收據表、RPC、旗標與20工具仍未正式上線。
