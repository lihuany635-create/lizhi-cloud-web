# 帳戶候選獨立技術與安全複核

2026-12-07（Asia/Taipei）；獨立複核執行者：同工作階段獨立AI審查，不是外部稽核或正式驗收。

| 發現 | 修復與證據 |
| --- | --- |
| 同步回讀覆蓋網路等待期間的新編輯 | request_id核對，IndexedDB同事務保存owner衝突副本；真實IndexedDB API測試通過 |
| 缺少讀回version也可能被認為成功 | Edge/browser均嚴格驗證正安全整數、ID、版號下限；缺版號負例測試 |
| 切帳時將其他owner資料重新標記成本人 | SELECT真實user_id＋eq本人，回傳後重核；browser RPC核對JWT session_id，錯工作階段拒絕 |
| 已刪帳戶歷史交易無法被空白裝置同步 | 只對雲端歷史讀回允許tombstone參照，普通create仍拒絕；空白IndexedDB實測 |
| 共用本機帳本在切帳後可能混算 | 全ledger持久owner binding，切換者讀寫同步與備份拒絕，保留原資料 |
| 概覽持股市值刷新及外幣格式 | 持股onChange重算快取估值，TWD明示，外幣分列不換匯混加 |
| SQL關聯／資源界線 | 同owner advisory lock、cards/goals/funds/salary守衛、5000記錄上限；三種關聯真實P1/P2表測試 |

獨立審查者曾實際執行兩個隔離引擎環境（PGlite0.6.2／fake-indexeddb6.2.4）：10/10 PASS、0 SKIP；認定所指出高/中風險已修，未再發現可證實的候選阻擋漏洞。其後僅增補OAuth有效claims負例、原五種交易RPC回歸與恢復原include旗標測試；精確候選CI另列。

尚待獨立正式驗收：原站實際26項載入、真實手機/第二帳號/撤權、正式有效帳戶寫入、正式發布。隔離測試不代表這些已通過。

PR125整合後追加檢查：保留原持股scope修復及原4項資產測試，新增登出/切帳即時清空本機UI快取與草稿、讀取epoch防舊回應復活；正式跨帳號實機仍未測。
