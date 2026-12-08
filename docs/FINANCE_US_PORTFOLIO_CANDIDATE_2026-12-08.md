# 美股正式持股擴充｜需求確認與候選計畫

狀態：候選已封裝、未部署，待本人批准。基線 main b349332（PR128）；原私人Site v12，沿用原帳戶、持股資料表與/mcp。

## 本人已確認
支援美股股票/ETF、整股及小數股、美元成本，自動報價/美元兌台幣參考匯率，原幣及台幣市值/成本/損益/權重，台美分項與合併。既有26工具直接擴充；本人驗證、RLS、CAS、持久request_id、軟刪除與成功讀回維持。私人備註不上傳，不執行買賣/轉帳，不新增Site或資料庫。

## 接手差異與實作
PR128已有 US: 代號及人工估值快照，但股數仍為整數、行情工具只接受台股，額外 finance_us_valuation_refresh 不符本次26工具要求。新候選將讀取自動化接回原finance_holdings/finance_stock_quotes；舊快照資料保留作歷史，不讓它無條件蓋過新報價，不再另外暴露人工刷新工具。

- 裸美股代號 AAPL/VOO/NVDA 正規化為US:前綴；台股既有格式不變，跨市場/幣別修改拒絕。
- US股數支援至6位小數，TW保持整數。用numeric儲存，版本/收據同步保護不變；只追加欄位與相容函式，不重跑既有遷移。
- 每檔可設定券商費用：比例、每股、最低、固定及監管費率；未設定時淨損益為未知，顯示稅費前損益，不假設零費用、不套台股證交稅。券商實際方案尚待本人回覆，開發不依賴答案。
- 固定HTTPS行情來源，僅傳公開代號及USD/TWD，不傳持倉數量/成本/帳戶/UID；限制回應大小、逾時、請求量、快取及單一進行中請求，拒絕轉址與來源錯誤。
- 報價/匯率失敗保留最後有效值及原始時間並明示過期；從未取得時為null。估值未知不當0，合併總額區分已知小計與完整總額，權重未知時不假稱完整。

## 舊帳戶遷移閘門（本次不操作正式資料）
正式部署另批，且本人美股完整登記、精確標的/股數、有效報價及匯率、市值與重複計算核對完成後，才以唯一帳戶ID、expected_version、request_id將「美股(略算)」停止納入總資產並封存（帳面參考90704，必須正式讀回核對，不憑名稱/金額直接猜）。原交易與payload保留，不修改「美金(略算)」。未完成前任何遷移函式必須拒絕；不建立假持股驗收。

## 驗收與回退
隔離PostgreSQL、兩裝置、原26工具Schema/Worker、台股回歸、小數精度、CAS/持久防重/跨owner、來源偽造/逾時/缺匯率/舊值、券商費與市場隔離、資產排重及雙帳戶遷移保護；獨立技術安全複核。包裝Draft PR及原Site候選，禁止自動合併/發布。
回退先關美股新寫入/自動行情，保留numeric股數、US讀取器、軟刪、收據及歷史快照；不可回退成bigint截斷股數，不刪表/重建帳本。舊帳戶尚未通過估值前不封存；若已核准遷移又需回退，先核對資產來源後用CAS反向設定，避免雙算。

## 已知限制
執行環境的公開行情連線目前有網路/HTTP503失敗，正式自動來源能力須獨立live probe驗證；合成測試不冒稱外部來源可用。手機/第二帳號/撤權/正式有效寫入及舊帳戶遷移一律另列NOT_TESTED。

## 候選交付與實際證據（2026-12-08）

本機完整回歸 **833/833 PASS、0 skip**，含真PGlite SQL及IndexedDB隔離；美股新增專測13組（外部來源mock不是正式live）、既有TW/US、原26契約、實際候選Worker gate/單次POST、帳戶/預算/Goals/網站快取回歸均執行。獨立AI安全複核最後針對性13/13 PASS、0 skip；複核指出的SQL CASE、精度界限、來源時間倒退、瀏覽器遺失舊FX、未知net誤0均已修。最後再補部分估值權重：完整weight=null，knownWeightPct/weightBasis明示已估值小計；不是完整投資占比。

真隔離SQL驗證：US小數至6位/成本4位、fee JSON重排同步、持久request journal、immutable舊收據與最新讀回、CAS衝突、跨owner/RLS、軟刪/兩裝置/tombstone、本機備註不上傳、原帳本count不變。DB行情快取測試涵蓋service-only、拒絕私人欄位、來源時間不倒退。PostgreSQL16多連線競爭由CI另驗，不能以PGlite代替並行證據。

自動估值採15位有效數運算；nativeCost或換算後TWD金額超過1e12拒絕估值，保留原股數/均價，不輸出假精度。股票/FX超過30日不再當可用估值；5日以上或故障保留者明示stale、complete_market_value=null。未曾成功取得時price/FX/net/完整總額為null，不假0。成本使用目前參考匯率換算，**不是歷史換匯成本或已實現損益**。輸入平均成本含買進費用；每檔fee_schedule估算賣出端費用，實際帳單為準。

公開來源實測檔 `finance/holdings/verification/us-portfolio-evidence/local-public-source.json`：AAPL/VOO/NVDA與FX皆FAILED_OR_UNAVAILABLE，不宣稱最新市場報價可用。CI另跑固定公開代號probe並保存artifact；該診斷失敗不偽裝為測試PASS，也不讓網路故障蓋過程式安全測試。正式Edge連線仍需批准後驗收。

## 正式候選範圍、SQL與封裝

- 原Site候選 `finance/sites/us-portfolio-candidate/worker.mjs`，原project ID與/mcp、原真實平台principal驗證、原Secrets轉接，protocol版本3.4.0-us-portfolio-candidate。原Site實際發布版本仍是接手時v12；本次未發布。
- 完整26 Schema：`finance/sites/us-portfolio-candidate/tool-schemas.json`。`node scripts/build-finance-us-site-candidate.mjs /absolute/empty/output`只封裝，不推送/發布。
- **僅批准後**套用兩份新候選SQL：`finance/holdings/sql/us-fractional-portfolio-candidate.sql`（shares改numeric、fee_schedule欄位與保護trigger、原service-only holding_write原地替換）；`finance/holdings/sql/us-public-market-cache-candidate.sql`（同專案新增公開行情快取表、service-only固定批次RPC）。原帳本/帳戶/預算/Goals/RLS政策不改、不重跑既有遷移。
- 同專案新快取不是帳本，payload只含公開代號/價/FX/來源時間，無owner/數量/成本/備註；201項內一次批讀/批寫，各2500ms上限，不逐檔掃正式帳本。上游最多4個並行股票GET+1FX、7秒預算、無重試/轉址；快取60秒，失敗可跨冷啟動取最後有效來源時間。快取讀/寫失敗時不宣稱持久保存成功。
- 三個既有Edge入口載入同一provider：原Site MCP、原OAuth MCP（唯讀持股不擴寫權限）、原quotes代理。只原地更新，維持既有Auth/allowlist/本人UID。OAuth工具清單不擴充為持股寫入。
- 前端loader18/SW182與持股資產pin同步；原帳戶排除資產、封存/刪除及歷史交易語意沿用。

## 原26工具（原名保留）

`finance_status`, `finance_accounts`, `finance_cards`, `finance_month_summary`, `finance_recent_transactions`, `finance_references`, `finance_create_transaction`, `finance_budget_summary`, `finance_budget_categories`, `finance_budget_set`, `finance_goals_month_report`, `finance_goals_salary_get`, `finance_goals_salary_set`, `finance_goals_goal_set`, `finance_goals_allocation_set`, `finance_holdings`, `finance_stock_quotes`, `finance_holding_create`, `finance_holding_update`, `finance_holding_delete`, `finance_account_create`, `finance_account_update`, `finance_account_delete`, `finance_account_restore`, `finance_account_archive`, `finance_account_list`。

PR128額外人工`finance_us_valuation_refresh`退出對外目錄，呼叫明確回VALUATION_RETIRED_USE_HOLDINGS；原快照表與收據保留，不刪歷史。自動報價回到原2個查詢工具。

## 批准後部署與回退步驟

1. 先重新核對main/原Site/三個Edge正式版本並備份原碼、Schema、Secrets**名稱與存在狀態**、帳本/持股/預算/帳戶摘要（不得輸出Secrets）。登記監控before/after，官方GB/費用未知仍明示未知。
2. 暫關原持股寫入旗標，套用上述新候選SQL；核對schema/RPC權限，不更動正式紀錄。
3. 更新原三個Edge；先owner唯讀、匿名/他人/撤權拒絕與自動公開行情live，確認26工具與TW/US估值，再按已批准範圍恢復原寫入旗標。新可選止損旗標`LIZHI_FINANCE_US_AUTOMATIC_ENABLED=false`會停外部美股請求、僅回可用舊快取並標stale；未設定則沿用自動模式。所有原Secrets不覆蓋。
4. 原Site原地Private發布、一般ChatGPT確認26工具與唯讀查詢。無實際正式持股寫入指令時不建測試持股。
5. 異常先關持股寫入/自動來源，保留**目前numeric相容讀取器**與原財務服務。不可把shares改回bigint，不可回退到拒絕小數股的舊讀取器；必要時回退TW其他模組，但保留US讀取/快取、request journal與全部資料表。舊Site/Edge source保留作對照，不盲目整包回滾。

## 尚未驗收及遷移限制

**NOT_TESTED**：新候選正式Site/Edge/一般ChatGPT原生26工具、正式Edge上的自動行情/FX、真手機/第二帳號/撤權、本人美股實際登記及券商費核對。候選沒有更動任何正式財務紀錄。

`legacy-us-plan.mjs`是唯讀planner，要求本人提供完整id/code/shares/version manifest、確切帳戶ID/版本、當前有效自動行情及方向正確FX。它不執行任何帳戶更新；規劃不是日後可重用授權憑證。**原子持股版本重核與帳戶封存執行器尚未實作，正式遷移不在本候選內自動進行**；既有兩次帳戶工具呼叫不足以保證並行原子性。需本人持股登記與市值確認後，先完成執行前原子重核方案再操作，不能先排除90704再聲稱完整遷移。「美金(略算)」及正式歷史資料保持不動。


## CI 外部來源證據補充

候選初版 `eb530347b1a6156b2da597964dee1b5cb9c7321b` 的 GitHub Actions run `48047663413` 已實際驗證 **AAPL、VOO、NVDA、TWD=X 全部HTTP200**，股票與FX格式/方向/來源時間全部有效，檔案 `finance/holdings/verification/us-portfolio-evidence/ci-public-source-eb5303.json`；artifact ID16161876032，digest sha256:109884395e5eec64119317c7226d24a83695315bf45c1bf34d5093d3f3da2f4d。此為CI固定公開代號live，**不是正式Edge或本人持股端到端驗收**。本機網路失敗證據仍保留。

同次CI：PostgreSQL16隔離與台/美小數持久防重多連線競爭全部通過；原26工具/833回歸通過；Deno發現normalizeMarketCodes回傳推斷含null，已以分支throw收窄為string（保留非法格式拒絕），後續精確SHA CI為準。其餘14個workflow通過。
