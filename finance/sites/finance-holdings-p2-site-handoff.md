# 立之理財管家｜持股 P2：原 Private Site 擴充交接（候選，未發布）

只修改**原有**私人 Site：`https://lizhi-finance-agent-20261025.lihuany635.chatgpt.site`。不建立新 Site、新 MCP 或新資料庫。本文件是交接說明，**AI 無法代為發布 Site**，須本人操作或明確授權後執行。

## 依賴與順序（每一步都需本人批准）

1. **正式 SQL**：`finance/holdings/sql/p1-holdings-versioning-candidate.sql`（新增 `version`、`tax_category` 欄與 `lizhi_finance_holdings_settings` 表；純新增，不刪資料）。已在隔離 PostgreSQL（CI `holdings-postgres`）驗證，**尚未套用正式庫**。
2. **正式 Edge**：重新部署 `lizhi-finance-site-mcp`，新增檔案：
   - `finance-holdings-site-contract.mjs`、`finance-holdings-site-edge.mjs`
   - 共用模組（目錄前綴部署）：`../_shared/finance-holdings-mcp.mjs`、`../_shared/finance-holdings-math.mjs`、`../lizhi-finance-quotes/quote-core.mjs`
   - 同時重新部署 `lizhi-finance-quotes`（分批＋重試＋`failed` 清單）與 `lizhi-finance-mcp`（OAuth 外掛，共用同一份持股報表）。
3. **Edge 開關**：Secrets 設 `LIZHI_FINANCE_HOLDINGS_MCP_ENABLED=true`。未設或非 `true` 時，`tools/list` 維持原 15 項，呼叫持股工具回 `HOLDINGS_NOT_CONNECTED`（fail closed）。沿用既有 `LIZHI_FINANCE_SITE_OWNER_UID`、`LIZHI_FINANCE_SITE_OWNER_EMAIL`，每次呼叫重新核對本人 Auth 帳號（與 Goals 相同）。
4. **原 Site**：先備份既有 Worker/頁面設定供回退，**只在工具註冊清單附加下列 2 項**，其餘保持不變。

## 附加的 2 個工具（皆唯讀）

正式 schema 以 `supabase/functions/lizhi-finance-site-mcp/finance-holdings-site-contract.mjs` 的 `FINANCE_HOLDINGS_TOOLS` 為唯一來源，勿手寫寬鬆版本。

1. `finance_holdings`：無參數（`{}`，`additionalProperties:false`）。回傳本人雲端已同步持股、即時報價、市值、估算賣出費稅（本人在網頁儲存的手續費折數／最低手續費、每檔證交稅類別）、未實現損益、今日損益、權重。
   - 無報價的持股 `price:null`、不計入合計（**絕不以 0 元計算**）；看 `quote_coverage`、`totals.partial_valuation`、`quote_status`（`ok`/`partial`/`unavailable`/`no_holdings`）。
   - 缺昨收時 `day_change:null`。
2. `finance_stock_quotes`：`{codes: string[1..10]}`，每個代號符合 `^[0-9]{4,6}[A-Za-z]?$`、不可重複。公開報價查詢。

兩者都不接受 owner／user_id；Edge 一律使用固定的已驗證本人。

## 正式驗收標準（分別證實，不可只看一項）

- [ ] 正式 SQL 已套用並讀回欄位、觸發器、RLS（含 RESTRICTIVE 允許名單）、anon 無權限。
- [ ] 正式 Edge 版本號與 repo 檔案一致；旗標關閉時 `tools/list` = 原 15 項（順序、schema 不變）。
- [ ] 旗標開啟後 Edge `tools/list` = 17 項，前 15 項逐字不變。
- [ ] 原 Private Site 仍 Private＋本人驗證；非本人／登出／偽造 principal／帶 Origin 的請求被拒。
- [ ] ChatGPT 重新載入工具後實際列出 2 個新工具；本人真實呼叫 `finance_holdings` 讀回的檔數與網頁「即時持股」一致；`finance_stock_quotes({codes:["2330"]})` 有價格。
- [ ] 回應不含備註、金鑰或其他使用者資料。

**Edge 出現 17 項不等於 Site 能提供 17 項**；必須在 ChatGPT 端實際讀回。

## 回退

依序：Site 回原 15 項 → Edge 關閉 `LIZHI_FINANCE_HOLDINGS_MCP_ENABLED`（或回上一版）→ SQL 欄位與設定表保留（有預設值，v1 程式會忽略；不得擅自刪除正式資料）。
