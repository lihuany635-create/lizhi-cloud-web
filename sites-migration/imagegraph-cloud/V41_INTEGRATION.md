# 映構 v41 候選整合與操作補充

狀態：候選。未正式部署、未遷移或刪除正式資料，未新增付費服務或 OAuth 權限。

## 來源與保護

基底為原 Site v40 source `c0a0ec43221d941d35f208a084ede5a455299a11`；沿用原 Site、BUCKET 與本人驗證。候選沿用 PR #132 的 workspace index/store/archive 模組，保留原 37 項工具定義及 fileParams，新增 16 項，共 53 項。不可將 GitHub 候選提交、版本保存或測試模擬器當作正式發布。

前一份尚未推送的暫存 checkout 被工作環境清理；已從原 Site 原始碼與既有 GitHub 候選恢復，並重跑驗證。舊的測試數字不直接視為本次重建來源的結果。

## 已實作

- 作品、集數、場景、多畫布、排序、複製與可復原封存。
- 跨畫布共用素材、固定版本及使用位置索引。
- 任務依賴、下一個可執行任務、進度、中斷與接續、取消及候選保存證據。
- 同一 R2 權威來源的不可變 B-tree 分頁；每頁最多 64 筆，葉節點另受 256 KiB 大小限制，分支最多 32 個子節點。
- workspace 局部更新、分段任務、收據、操作紀錄及歷史；revision/CAS/request_id 防重保護。
- 新專案使用分區格式；v40 單文件保持可讀，讀取不自動遷移。原工具的完整讀取仍可取得完整資料；網頁另用畫布與任務分頁。
- 原圖依 SHA 去重、各版本原圖核對、Drive 讀回、分段中繼資料備份、版本清單交叉校驗、隔離恢復及來源歷史保留。
- Google 404 限次查核；上傳結果不明先查固定名稱與雜湊，不盲目重傳。租約與操作進度存在 R2。
- 空白規格回傳 SPEC_INVALID / 400 與缺少條件，不再籠統回 500。
- 網頁作品管理欄、階層目錄、共用素材、任務進度、歷史恢復、容量與備份入口；沒有未儲存編輯時，每 20 秒核對所選畫布 revision。

## 驗證與限制

本次重新執行完整 Node 回歸、型別及正式建置。詳細數字與完整日誌隨候選證據保存。

獨立儲存驗證包含 5,001 筆索引、2,101 筆任務、2,002 筆收據、大小分頁、損毀拒絕、跨 owner、衝突與防重。真正本機 Miniflare R2 完成 501 筆任務壓力、局部更新與重新開啟驗證；不是正式 R2 容量或流量驗收。

私人端到端證據另存在本人 Drive，未放入 GitHub：已實際生成三張連續原圖、讀回 SHA、完成三份原圖與中繼資料備份並恢復三個隔離副本；包含兩集、三場景、四畫布、一項共用原圖、兩個使用位置與三個依賴任務。恢復後的新來源可讀回六種原圖雜湊、固定 spec_hash 及已保存任務。這是候選 handler＋本機持久 R2＋真實 Drive 連接器組合證據；不是已發布 Site 的 v41 正式端到端驗收。

桌機與 390px 預覽只確認匿名驗證拒絕及錯誤畫面；登入後桌機／手機畫布操作仍未正式驗收。獨立安全複核、正式跨帳號／源站邊界、Drive 後端實際 OAuth、無人執行器啟用、舊本機資料實際遷移，仍待完成。不宣稱正式上線。

## 操作流程

1. 在原映構開啟「作品」，建立作品，再建立集數／場景與畫布；原專案保留在「專案」。
2. 畫布可切換、複製、排序或封存；有未完成任務時不允許封存。
3. 匯入圖片後，「登記共用素材」固定某個版本；在另一畫布引用後再加入節點。引用不改寫來源原圖。
4. 使用原有節點拖曳、六類語意連線與生成條件。網頁只讀所選畫布，原圖預覽按當前節點、素材頁及候選頁取得。
5. 任務佇列的 queued/prepared/returned/saved/completed 是製作進度。AI 品質檢查及作者採用仍由原候選介面分開處理。已有候選時先保存或接續，不重新生成。
6. 從「畫布歷史」恢復時建立新 revision，不回退收據；備份恢復建立新隔離專案，不能覆蓋來源。
7. 容量的分區索引數字不包含全部不可變歷史、原圖、孤立分段或官方 R2 配額；不是「無限容量」。不自動刪除任何原始資料。

## MCP 操作

作品：create_workspace/list_workspaces/get_workspace/workspace_page/workspace_item/workspace_mutate。
畫布與素材：create_workspace_canvas/use_shared_asset；原有節點、連線、圖片與生成工具不變。
佇列：next_workspace_action；workspace_mutate 的 job.* 與 workspace_operation。
備份：backup_project/verify_backup/restore_backup_copy；歷史：restore_history；容量：project_capacity/project_page。
以上名稱均以前綴 imagegraph_ 呼叫；寫入一律提供明確 ID、expected_revision 與 request_id。workspace_page 可用 uses 的 shared_asset_id 冒號前綴、素材 kind/tag 前綴查詢；每次最多 64 筆。

跨專案建立與素材引用使用持久操作紀錄與確定性子 request_id；不是假稱多個 R2 key 的分散式原子交易。失敗後用原 request_id 查 workspace_operation，保留已建立的私人資源，再核對及接續，不刪除來源。

## Drive 與背景執行

ChatGPT Drive 連接器與 Site OAuth 分開。候選伺服器倉庫只在既有 OAuth 設定可用且 IMAGEGRAPH_DRIVE_BACKUP_WRITE_ENABLED 明確啟用時提供寫入。不能把連接器令牌交給網站，不能接受工具參數中的自稱成功、私有或授權旗標。未授權時明確回報 DRIVE_BACKUP_AUTHORIZATION_REQUIRED。

啟用前需由本人確認既有 OAuth 客戶端、最小權限、離線授權及 Secrets；本次沒有配置或擴權。OpenArt 付費提交未啟用。普通對話結束不代表模型繼續常駐；既有自動化未被修改，新版佇列執行器需另行批准與實際驗收。

## 正式發布與回退

正式發布、正式資料遷移／刪除、OAuth 擴權及付費生成需本人另行批准。正式驗收未通過前不標 done。版本保存不是部署。回退使用原 v40 已成功版本與 source c0a0ec4；舊單文件及原圖不搬移，新候選分區保留而不自動刪除。發布前重新核對最新 Site 原始碼及 GitHub 分支，避免覆蓋其他對話的修改。


## 檢視與執行

v41-integrated 是原 Site 的候選原始碼／CI 鏡像，不是第二個 Site 或部署設定。完整變更為 v41-integration.patch，僅可對指定 v40 基底先執行 git apply --check，再由原 Site 原地套用。新的正式來源若已前進，必須先重整合。沒有授權時不得合併到正式主線或部署。CI 鏡像以 node --test tests/*.test.mjs 執行，不包含真正 R2 引擎；R2 壓力與完整建置證據來自原 Site checkout。
