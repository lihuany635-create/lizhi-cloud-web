# 持股 P3 寫入：原私人 Site 部署候選（未發布）

本次需求已確認：在 PR #123 的 P0～P2 上追加三項寫入工具，沿用同一持股表、本人驗證、Secrets、原 `/mcp`；20 項工具。只準備候選，正式 SQL、Edge、Pages、Site 及旗標均等待本人批准。

## 原站與候選

- Project：`appgprj_6ade1ce34a3c8191a223422c01c70439`
- URL：https://lizhi-finance-agent-20261025.lihuany635.chatgpt.site
- 本次唯讀取得正式 Site v7、owner-only；來源 `ab60bc52f5581d448882b13a4ec367413f75f117`。
- `holdings-p3-candidate/worker.mjs` 是該正式來源的完整擴充候選，保留原路由、原15契約、本人驗證與錯誤分類。未推送到 Sites 來源、未保存 Site 版本、未部署。
- `holdings-p3-candidate/hosting.json` 保留原 project_id 與 capabilities。
- `holdings-candidate-tools.mjs` 與候選 Worker 的 20 項 schema 有逐項一致性測試。
- 若正式 Site 在批准前已前進，先重讀來源並合併差異；不可直接覆蓋新版本。

## SQL（須另行批准，這次未套正式庫）

1. P0 原 `lizhi_finance_holdings` 表已存在，不重建。
2. 按 PR #123 的 P1 候選升級 version、tax_category 與 settings（如已部署先核對，不盲目重跑）。
3. `finance/holdings/sql/p3-holdings-writes-candidate.sql`：新增一張防重收據表 `lizhi_finance_holding_requests`（非第二帳本），同交易保存 intent/receipt；RLS 開啟，anon/authenticated 無權讀寫，service_role 只有 SELECT。
4. 新 RPC `lizhi_finance_holding_write(uuid,uuid,text,text,bigint,jsonb)` 僅 service_role 可 EXECUTE，固定 search_path；同 request_id 用 transaction advisory lock，同 holding 用 row lock/CAS。失敗整筆回滾。
5. 原持股表新增禁止硬刪除／復活 tombstone 的觸發器，原 RLS 不變。新工具不碰消費帳本、餘額、預算或真實銀行交易。

## Edge（同一 lizhi-finance-site-mcp，不建立其他 Function）

保留 PR #123 的所有原依賴，新增 `finance-holdings-write-contract.mjs`、`finance-holdings-write-edge.mjs`；更新 index、edge-core。共用 holdings report 加 ID/version/registered_name/tax_category，OAuth 外掛仍只有原有唯讀權限。

- `LIZHI_FINANCE_HOLDINGS_MCP_ENABLED`：原 P2 持股讀取旗標。
- **`LIZHI_FINANCE_HOLDINGS_WRITES_ENABLED`：獨立寫入旗標，未設定或非精確 `true` 一律關閉。初次部署保持 `false`。**
- 原 Goals 旗標與本人 UID、Email、Site bearer 全部沿用；不新增或輪替認證資料。
- goals on / holdings off → 原15；holdings on / writes off → 17；holdings on / writes on → 20。
- 每次三項寫入先驗 Site bearer、Origin、live owner Auth，再驗寫入旗標與參數。沒有 Passkey 或額外人工確認欄位。
- 一次原子 RPC，不自動重試不明寫入；成功後再以固定本人與 ID SELECT 讀回。失敗回 `HOLDINGS_READBACK_FAILED` 或 `HOLDINGS_RESULT_UNCERTAIN`，不可宣稱已成功；只用同 request_id 解決不明收據。

## 工具參數與回傳

- `finance_holding_create({request_id,code,name?,shares,avg_cost,tax_category})`：ID 由資料庫產生、版本1。
- `finance_holding_update({request_id,holding_id,expected_version,fields})`：只接受非空允許欄位 patch。
- `finance_holding_delete({request_id,holding_id,expected_version})`：必須先用查詢 ID/版本核對本人指定持股；只軟刪除。指定不明先澄清，不擅自挑一筆。
- `tax_category`：auto/stock/etf/exempt；shares 整數 1～10億；avg_cost 正數、至多100萬、最多4位小數。
- 任意 owner_id/user_id、備註、時間戳或版本直接覆寫一律拒絕。
- 收據含 request_id、action、status、當次 holding 快照、另行讀回 current_holding、read_back_verified、ledger_changed=false。重送後若已被後續修改，原收據不改寫，同時展示目前版本。
- 持股查詢回 ID/version；尚未升級的舊表明確 version=null，不能猜版本或執行寫入。

## 原 Site 候選建置

```sh
node scripts/build-finance-holdings-site-candidate.mjs /absolute/empty/output
```

輸出只有 server/index.js 與 .openai/hosting.json。正式批准後才將候選接回原 Site 來源，使用 Sites 正式來源提交／封裝／private deploy 流程；禁止用 GitHub 候選 SHA 冒充 Sites 來源 SHA。未核准時不觸發任何 Site source push 或 private publication。

## 同步規則

ChatGPT 與網頁寫同一表、共用版本與 tombstone。網頁持股頁在可見、未編輯狀態每60秒安靜同步；切回分頁也同步，非盤中仍可同步，不依賴報價自動更新開關。背景／離線／編輯中延後同步，不宣稱瞬間送達。髒資料碰上新版本保留兩邊為衝突，私人備註保留於本機。網頁成功上傳後，ChatGPT 下一次查詢讀最新雲端版本。

## 正式批准後驗收

分別核對 SQL/權限、Edge版本、原 Site 仍Private、工具20項及原15schema一致、正式本人與權限。先讀取／無效參數測試，確認沒問題才依批准啟用寫入。有效寫入只使用本人真正要登錄的持股，不建立虛構正式持股、消費或投資交易。手機、第二帳號、撤權、ChatGPT端原生目錄須各自實測，候選單元與隔離通過不代表正式驗收。

## 回退

先關閉 `LIZHI_FINANCE_HOLDINGS_WRITES_ENABLED`，回到17或原15工具；Site 回上次已發布版，Edge 回備份版。保留收據、版本、tombstone與所有持股資料，不 drop/truncate/delete 表、不解除CAS或復活已刪紀錄。舊版網頁若不能維持新版本規則，只允許唯讀，不能盲目降回以時鐘覆蓋的同步。
