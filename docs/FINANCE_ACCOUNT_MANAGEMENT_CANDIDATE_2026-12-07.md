# 帳戶管理 MCP｜需求確認、實作與候選交付

狀態：開發中，未部署。原專案「理財管家」；2026-12-07（Asia/Taipei）。

## 已確認範圍
依本人本次完整需求，在 main 8a4545d 上保留原二十工具，追加 create/update/delete/restore/archive/list 六項，原 Site、/mcp、Edge、Supabase 不變。只交候選，不套用正式 SQL、不發布、不操作正式 ETF／持股／預算／交易。原站核對 v9、僅本人，工作台正式交接 Edge v23。

## 設計決策
- 帳戶仍存在 lizhi_finance_records，不建立平行帳本。新增獨立持久請求收據，server-owned version，CAS；初始餘額僅建立時設定，後續不可修改。
- 刪除保留 payload、歷史交易與關聯；檢查關聯數，歷史交易可保留，有有效信用卡付款連結或有效理財目標／薪資方案則拒絕，先由本人另行處理連結。恢復保留刪除前納入資產選擇並用完整交易重算，不建立資金異動。
- 封存仍可納入資產（資產並未消失），禁止新交易使用；已刪除排除資產。歷史報表保留標籤與關聯。
- 所有帳戶寫入透過同一原子 RPC；本人瀏覽器 wrapper 使用驗證後 auth.uid + 原 allowlist，拒絕第三方 OAuth。MCP 沿用真實 Site 本人及 Edge 活體本人驗證，獨立帳戶寫入旗標預設 false。
- 所有用戶輸入嚴格欄位白名單，不接受 owner/user。寫入後唯讀讀回，不重試未知結果；同 request_id 同意圖重放原收據，內容不同拒絕。
- 舊裝置不得直接覆寫受管理帳戶或移除 tombstone；版本衝突保留本機副本並採用雲端正式狀態。交易守衛與帳戶異動同鎖，避免封存競態。
- 資產以幣別分組，帳戶與持股分項呈現；只有本人指定帳戶 includeInAssets=false 才停止計入，不依名稱或金額自動刪除／合併。

## 驗收與階段
1. 契約、金額、欄位注入、原20工具不變；六項生命週期與讀回。
2. 隔離 PostgreSQL：持久重送／CAS／跨帳號／關聯保留／軟刪與恢復／封存／舊裝置防復活；無正式連線。
3. 本機儲存與同步：兩裝置、衝突副本、交易引用、資產排除與外幣不混加。
4. 原有工具回歸、候選 Worker 26工具與本人拒絕測試、獨立技術安全複核；精確候選 CI。
5. Draft PR、工具 Schema、SQL／Edge／同步變更、部署與回退手冊，工作台保存後讀回。正式發布需本人另批。

## 風險與回退
新 trigger 會拒絕舊帳戶覆寫，須先發布相容的網頁，再於核准窗口啟用守衛與新 Edge/Site；功能旗標最後開啟。異常先關閉帳戶寫入旗標，保留 tombstone、收據及版本，不移除防復活保護；回退只到支援新帳戶契約的相容版本。禁止還原舊盲目 upsert 或硬刪，禁止清空正式資料。

## 未驗收
正式部署、正式有效帳戶寫入、真實手機／第二帳號／撤權與實機跨裝置：NOT_TESTED。獨立審查結論以後附實際記錄為準。

## 開發證據更新
- 正式只讀盤點：原 Edge ACTIVE v23，取回原19檔備份來源；records 欄位、現有 account payload 欄位、三張 Goals 關聯欄位均實際核對，無讀取明細或金鑰。
- 本機完整 Node 回歸：804/804、0 skip（包含真正 PGlite PostgreSQL、fake-indexeddb）；原20 Schema與26 Worker完全一致。後續精確SHA的CI以PR結果為準。
- 全帳本持久owner binding：避免切換登入者後把相同 cash ID 的不同使用者交易混算；原資料保留。舊未歸屬帳戶登入後隔離，以本人雲端快照接管同ID，不自動上傳來源不明帳戶。
- Browser RPC 綁定已驗證 JWT 的 session_id，寫入切帳時拒絕；查詢及讀回以真實 user_id 篩選、重核身份，不能把其他帳號資料改標成本人。
- 空白裝置可拉回已刪帳戶的歷史交易；同步讀回與新建交易分開驗證，新增仍拒絕已封存／刪除帳戶。
- 同步等候期間的新編輯以帳戶ID、request_id檢查，IndexedDB同事務保存owner分區衝突副本，再採用雲端正式狀態；不靜默丟失修改。
- 讀回版號必須是正安全整數，缺版號／非數字不得宣稱成功。

## SQL 與 Edge 變更
候選SQL：`finance/accounts/sql/account-management-candidate.sql`（尚未套用）。
僅新增持久帳戶請求收據表（RLS、無使用者存取政策），不建立帳戶或交易平行表；原 records 新增帳戶/參照守衛，Goals三表新增關聯守衛，既有RLS政策不變。新增 service-only `lizhi_finance_account_write`、`lizhi_finance_account_list`，及由 auth.uid + allowlist + first-party session 約束的 browser wrapper。所有函式固定 search_path，收回 PUBLIC EXECUTE。

Edge新增兩個帳戶模組，原入口原地追加路由，保留原Owner Auth、Secrets、20工具。新增旗標 `LIZHI_FINANCE_ACCOUNTS_MCP_ENABLED` 與 `LIZHI_FINANCE_ACCOUNTS_WRITES_ENABLED`，未設定即關閉；不得覆寫既有 Secrets。

完整26項Schema見 `finance/accounts/tool-schemas.json`。Site候選來自原v9 source66ae94a4，完整真實verifyOwner與原/mcp保留；`scripts/build-finance-account-site-candidate.mjs` 僅封裝，不會推送或發布。

## 核准後部署順序（本次未執行）
1. 核對精確候選SHA/CI/審查結果，備份原Edge v23、Site v9與正式帳本/預算/持股摘要；登記監控。維護窗口暫停帳戶修改並通知舊裝置重新整理。
2. 在原專案套用本候選SQL一次，核對服務權限、RLS不變與無資料改動；原P1/P2/P3/P5/持股遷移不得重跑。以CLI產生正式migration歷史檔後登記，不直接把候選SQL當已部署。
3. 發布相容網頁資產（domain33/db48/sync-store2/sync3/home78、loader14、SW178），原Edge追加兩模組，帳戶MCP=true、writes=false。切換窗口內新網頁遇到缺RPC須維持失敗，不回退舊盲目upsert。
4. 原Site原地私人發布下一版，確認本人、/mcp、26工具及原20回歸。只唯讀/無效參數探針，不寫虛構正式帳戶。
5. 驗證正式本人與權限、再依核准範圍開帳戶writes=true；實際帳戶異動另須本人明確指令。本次需求不是刪ETF指令。
6. 前後摘要及用量登記讀回；真實手機/第二帳號/撤權不具設備時標NOT_TESTED。

## 回退細節
先關閉帳戶兩旗標，原20工具仍可使用；回原Edge v23／Site v9，不清除收據、版本或tombstone。網頁保留相容CAS版（不可回舊盲目upsert）；錯誤時允許唯讀，保留未同步本機紀錄。禁止drop account guards或硬刪以「修復」同步。資料復原僅透過本人指令、expected_version與restore RPC。關閉功能不會刪除任何資料。

## 上游整合
PR125已由其他流程合併至main e42c75f，本候選保留其持股scope／即時總覽刷新與原calculateAssetOverview API；另外以calculateAssetBreakdown分幣別。原四項估值測試不變，本次總回歸804/804。資產相關快取再升版至domain33/home78/loader14/SW178，避免與PR125重用同URL版本。Draft PR126，禁止自動正式發布。
