# 持股 MCP 十進位精度修正版

狀態：候選提交，未部署。基線 main 9b48cc43683df1984b66e5c5d0482f3d53b00118；只修持股新增/修改精度，原26工具原名保留。不建立Site、資料庫或正式SPCX持股，不修改Secrets、本人驗證、RLS、request_id、CAS及軟刪保護。

## 原因與修改

使用者輸入 SPCX、19股、USD平均成本147.2，在MCP外層JSON Schema被multipleOf:0.0001誤擋。JavaScript的147.2/0.0001為1471999.9999999998，二進位整除判斷無法可靠代表十進位精度。原Site/Edge的位數驗證尚未執行便遭外層拒絕。

- 移除有效持股create/update Schema中的小數multipleOf，保留number型別、正數、最大值、必填及拒絕額外欄位；描述明示精度。
- Site與Edge檢查數值canonical十進位字串及科學記號指數，不除以小數、不以epsilon放寬、不四捨五入、不改變原輸入值。
- avg_cost最多4位、US shares最多6位、fee_schedule的rate/perShare/minimum/flat/regulatoryRate最多8位；TW shares維持整數。147.20001、1e-7股、1e-9費率與0.1+0.2均拒絕。
- 前端Domain數字輸入支援1e-6；文字欄位先檢查原十進位精度再轉數字，尾端零不算額外精度，不以Number強轉掩蓋過長小數。費率與寫入讀回、雲端持股讀取使用一致判斷。
- 更新三個在測試中使用的Worker bundle及原26 Schema；舊正式回退來源不動。前端domain8、loader19、SW183同時更新。

## 實際驗證

本機理財完整回歸721/721 PASS、0 skip，包含真PGlite/IndexedDB隔離。新增SPCX/19/147.2 create→正式形態讀回→持久防重重送→CAS update(147.2345、1e-6股、1e-8費)→雲端讀取/另一裝置同步，確認版本及值不變形；過期CAS與原始SQL RPC超精度拒絕，原帳本筆數不變。這些全部是隔離資料，不是正式帳本。

獨立複核24/24 PASS（write-contract、Site Worker及holdings-mcp）；另以assert確認26工具不變、三bundle契約一致、本人驗證/CAS/HTTP/SQL未改。複核者本輪未另跑SQL，SQL證據來自主執行者的隔離整合測試，不能混為同一驗證。

schema掃描確認active create/update不含multipleOf。原台股、Goals、預算、帳戶管理、owner gate、軟刪、持久request_id及資料隔離回歸包含在721測試內。修正版精確Commit的GitHub CI另外列於PR/原工作台。

## 發布與回退交接

目前僅提交候選，正式Site/Edge/資料均未操作。無SQL遷移。

批准後必須同步原Site的MCP工具Schema與原Site MCP Edge契約；只改Edge不足以消除ChatGPT外層multipleOf。使用既有finance/sites/us-portfolio-candidate及build腳本在原Site原地Private發布，不建立新站。保留原/mcp、Secrets與本人驗證。發布後確認26工具及新Schema；既有對話可能快取舊Schema，必要時重新載入連線或在新對話驗收，不宣稱本候選已完成一般ChatGPT正式新增。

共享holdings-mcp新增hasDecimalPlaces依賴finance-holdings-write-contract.mjs，封裝原OAuth MCP的唯讀持股模組時也要包含該檔（不註冊寫入工具、不擴OAuth權限）。quotes代理本身不需改。前端以既有Pages流程更新domain8/loader19/SW183。

回退可還原上一版Site/Edge/前端程式（將重新帶回已知multipleOf誤擋）；不用動資料庫，保留numeric持股欄位、收據及所有資料。正式SPCX寫入、手機/第二帳號/撤權與發布後外層Schema更新均NOT_TESTED，待正式部署批准及真實本人指令。
