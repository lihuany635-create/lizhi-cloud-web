# 美股持股正式發布實錄｜2026-12-08

本人在候選7d124037/PR129驗收交付後明確批准「發布」。PR129已合併main cee6fef1259446c0f3e4c9911bf1917c34dfc52c。

原Private Site已原地發布v13；URL https://lizhi-finance-agent-20261025.lihuany635.chatgpt.site ，Source055003045a6385d5fff7623cd4532e7227a46c17，deployment appgdep_6b17e9c724548191b930ac8536a25111，succeeded/has_mcp=true，env revision3、僅owner、外部訪客0。原26工具清單未增加，原/mcp與Secrets不改。

同一Supabase專案正式版本：lizhi-finance-site-mcp ACTIVE v31；lizhi-finance-quotes ACTIVE v10；lizhi-finance-mcp ACTIVE v29。先以Site MCP v28暫關持股寫入，再套兩個新DDL、恢復原已核准旗標。未設定/覆蓋任何Secret。報價與OAuth初次上傳曾internal deploy error，核對未變更後以根index.ts的相容檔案布局部署成功；不隱瞞初次失敗。

正式遷移：finance_us_fractional_portfolio_20261208、finance_us_public_market_cache_20261208。shares已為numeric，fee_schedule存在，公開行情快取RLS開啟。匿名/一般authenticated不得讀cache表或呼叫batch/holding寫入RPC；service_role可呼叫指定RPC。原帳本/持股RLS policy前後完全一致，未重跑舊遷移。

## 正式來源修復

CI的Yahoo公開來源HTTP200，不代表Supabase Deno網路請求相同。首次正式讀US報價三檔都失敗、TW仍正常；在GET加上公開client user-agent後，透過一般ChatGPT原生finance_stock_quotes實際讀回AAPL/VOO/NVDA與USD/TWD，三檔+2330全部正價格、來源時間有效、FX方向正確、stale=false、failed=[]、upstream_errors={}。此為正式Site→Edge→公開來源端到端驗收，未依賴遠端瀏覽器或保持電腦開機。

本次修復只加相容公開來源標頭及白名單錯誤分類：HTTP狀態、JSON格式、網路及逾時各自回傳安全代碼；不回傳上游原始錯誤訊息、Token、請求或財務資料。不改工具名/權限/SQL。讀取報價附加upstream_errors，維持舊回傳欄位。

## 實際驗收

一般ChatGPT原生工具12次成功：status、accounts、cards、month_summary(2026-12)、budget_summary(2026-12)、goals_month_report、goals_salary_get、holdings、account_list、recent_transactions(limit1)、references、stock_quotes。status診斷：Site token存在/格式有效、owner_verified=true、HTTPS POST成功、backend HTTP200/token接受/UID格式有效；沒有輸出實際值。原生工具註冊共26，發布Worker的tools/list亦靜態26Schema相符。

匿名/錯bearer呼叫Site MCP Edge=401，帶瀏覽器Origin=403；quotes匿名=401、OAuth匿名=401。未具可用本人principal的Site HTTP探針=401（平台在Worker前擋下，該路徑不能當作tools/list成功驗收）。未偽造平台身分標頭繞過驗證。

部署前後正式records188、holdings2，兩者資料摘要完全相同；沒有新增/修改/刪除正式交易、帳戶、預算或持股。新公開cache4筆是AAPL/VOO/NVDA/FX公開資料，不是持倉或帳本。美股(略算)未封存/排除；美金(略算)未修改。

程式候選833/833、CI15/15通過。正式來源修復後財務全回歸720/720 PASS，含真PGlite/IndexedDB/兩裝置。廣泛全倉庫834測試首跑833PASS、1個非理財viewer CPU render時序測試失敗；該viewer獨立重跑17/17 PASS，不修改其他專案來掩蓋。來源標頭與錯誤分類新增測試覆蓋429/JSON/network且原始錯誤不洩漏。後續精確修復Commit的CI以Actions為準。

## 回退與未測

原Site v12/source951e2dd1及原Edge Site27/quotes7/OAuth25已保存在原Site私人來源rollback/us-portfolio-v12-predeploy；包含原holding RPC、欄位/政策/摘要。遇問題先停持股寫入及自動來源；保留numeric相容讀取、request journal及全部資料表，不把小數股回退bigint。不要盲目將舊整數讀取器整包覆蓋。

NOT_TESTED：正式美股新增/修改/刪除（沒有本人實際資料指令，不建測試持股）、真手機/第二帳號/撤權、獨立正式quotes browser JWT與OAuth授權session。第三方及跨owner隔離已有隔離SQL/單元證據，但不宣稱真實第二帳號測過。券商費未提供時顯示稅費前及未知淨額。原子舊帳戶遷移執行器尚未實作，只有唯讀manifest/估值planner，不能封存粗估帳戶後宣稱已完整遷移。
