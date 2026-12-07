# 立之理財管家｜美股與美元換算候選 v0.1

**候選／未發布。不含帳戶管理，不改正式資料。** 基底為原倉庫 main e42c75f516b460bd73204d9454c087115ac711f3（持股已納入總資產的 PR #125）。帳戶管理由另一項工作處理；若其變更先進 main，合併前需重跑兩邊回歸，不能覆蓋其帳戶或 Worker 更新。

## 行為

- 台股原代號不變；美股用明確市場前綴，例如 `US:AAPL`。美股平均成本、股價、原幣市值和損益保存／標示為 USD，持股明細顯示 USD/TWD 匯率、資料來源、報價時間與匯率時間。
- 台幣持股估值採美元市值 × USD/TWD 參考匯率，四捨五入到台幣元，再併入總資產與淨資產。美股成本的台幣估算是以同一當期匯率換算，不是歷史匯差。美股不套用台股證交稅或手續費，不推算美股今日損益；不交易、不調整現金或帳本。
- 缺股價或匯率時剔除該筆台幣估值並標示部分估值；若已有美元報價，仍顯示美元市值。超過五日的股價或匯率不納入。手動估值帳戶若已包含同一股票，要另外由本人用現有的「納入總資產」設定避免重複，不自動改帳戶。
- 不是未上市股、員工股、代幣化或代理標的的自動估值服務；先核對精確代號及交易所，不自動匯入任何暫存持股。
- 沿用 20 個工具，更新 `finance_stock_quotes`、`finance_holdings` 及既有持股 CRUD 的市場格式，無新增帳戶工具。Owner、RLS、版本鎖、防重、軟刪除、資料讀回不變。持股跨市場修改會被阻擋，以免把既存原幣重新解讀。MCP 的美股 `avg_cost` 和 `price` 是美元；彙總及 `market_value` 是 TWD，原幣市值另列 `native_market_value`。美股稅類必須為 `auto`。

## 依賴、測試及上線閘門

- Twelve Data public-market API：只用固定 API 網域；只傳股市代號與 USD/TWD，不傳股數、成本、持股 ID、帳戶或使用者。API key 僅放原 Supabase 後端 Secret `LIZHI_FINANCE_US_TWELVE_DATA_API_KEY`，不可寫進補丁、前端、Site Worker 或對話。未設定／限流時台股照常，美股依可用資料顯示待估值。不保證即時等級或免付費，未申辦方案。
- upstream：[/quote 欄位](https://support.twelvedata.com/en/articles/5195429-pre-post-market-data)、[/exchange_rate 回應](https://twelvedata.com/docs/advanced/batch-requests)。現有 Edge owner 驗證在所有上游查詢之前。否決錯誤市場、代號、幣別與匯率方向；有快取與請求上限。
- 跑 `HOLDINGS_PGLITE_MODULE=/path/to/pglite/dist/index.js node --test tests/finance-*.test.mjs finance/tests/*.test.mjs`。含 9 項海外測試與合成兩裝置跨同步。SQL 另用隔離 Postgres 引擎執行 P1/P3/US 腳本兩次套用、owner/RLS/CAS、防重、軟刪及帳本雜湊讀回。不是正式 OAuth 或手機實機驗收。
- 請以原私人 Site 資料為基底逐項合併 Worker，不能覆蓋其他已發布的新功能；先完成已有 P3 RPC 的備份核對、批准、整套 Deno／CI 及付款方案檢查。按受控窗口更新原報價 Edge、原兩個 MCP Edge、原私人 Site、Pages 及 additive SQL；更新後在手機和電腦強制重新載入，才允許登錄第一筆美股。正式報價／匯率及瀏覽器整合仍待實際部署驗收。
- 回退：先停止新寫入（使用既有持股寫入旗標，網頁暫停錄入），可移除美股 provider key 使美股顯示未估值但保留台股；保留兼容 US: 編碼的讀取器及 SQL 限制，不能把舊版不識別 US: 的讀取器或舊 constraint 強套在已有美股資料上。不得刪除或轉寫既有持股、歷史或收據。
