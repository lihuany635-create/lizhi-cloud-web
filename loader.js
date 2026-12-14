// 立之雲端庫：功能按需載入。
// 首頁只載入核心；進入某個功能時才下載該功能的 script，依原本順序執行一次，再呼叫 app.js 註冊的啟動函式。
// 各功能只依賴核心（app.js、auth.js），彼此之間沒有依賴，所以可以分開載入。
(function(){
  "use strict";
  const GROUPS={
 "weave": [
  "./knowledge-weaving-validator.js?v=20",
  "./knowledge-weaving.js?v=20",
  "./ai-center/ai-center.js?v=1"
 ],
 "finance": [
  "./finance/domain/finance-domain.js?v=33",
  "./finance/domain/backup.js?v=32",
  "./finance/storage/finance-db.js?v=48",
  "./finance/ui-model.js?v=31",
  "./finance/domain/finance-transaction-template.js?v=1",
  "./finance/parsers/finance-amount-parser.js?v=2",
  "./finance/parsers/finance-date-parser.js?v=1",
  "./finance/rules/account-aliases.js?v=1",
  "./finance/rules/card-aliases.js?v=1",
  "./finance/rules/merchant-rules.js?v=1",
  "./finance/rules/category-rules.js?v=1",
  "./finance/rules/transaction-keywords.js?v=1",
  "./finance/domain/finance-rule-engine.js?v=1",
  "./finance/rule-memory/finance-rule-memory.js?v=1",
  "./finance/rule-memory/finance-rule-memory-store.js?v=1",
  "./finance/rule-memory/finance-rule-memory-sync.js?v=1",
  "./finance/ai/finance-ai-context.js?v=3",
  "./finance/ai/finance-ai-prompt.js?v=1",
  "./finance/ai/finance-ai-output-guard.js?v=1",
  "./finance/ai/finance-ai-gateway-connector.js?v=2",
  "./finance/remote/finance-ai-host-id.js?v=1",
  "./finance/remote/finance-ai-job-store.js?v=2",
  "./finance/remote/finance-ai-job-connector.js?v=2",
  "./finance/remote/finance-ai-host.js?v=3",
  "./finance/remote/finance-ai-host-launcher.js?v=1",
  "./finance/ai/finance-small-model-parser.js?v=4",
  "./finance/domain/finance-ai-draft.js?v=54",
  "./finance/domain/finance-entity-resolver.js?v=1",
  "./finance/domain/finance-draft-validator.js?v=1",
  "./finance/domain/finance-commit-payload.js?v=1",
  "./finance/domain/finance-commit-controller.js?v=1",
  "./finance/voice/finance-voice-input.js?v=1",
  "./finance/advanced-voice/finance-command-router.js?v=1",
  "./finance/advanced-voice/finance-multi-transaction-parser.js?v=1",
  "./finance/advanced-voice/finance-session-context.js?v=1",
  "./finance/advanced-voice/finance-ledger-query.js?v=1",
  "./finance/advanced-voice/finance-review-basket.js?v=1",
  "./finance/sync/finance-sync-store.js?v=2",
  "./finance/sync/finance-sync.js?v=3",
  "./finance/budget/budget-domain.js?v=2",
  "./finance/budget/budget-owner.js?v=1",
  "./finance/budget/budget-local-store.js?v=2",
  "./finance/budget/budget-cloud-store.js?v=1",
  "./finance/budget/budget-defaults.js?v=1",
  "./finance/budget/budget-sync.js?v=1",
  "./finance/budget/budget-ui.js?v=3",
  "./finance/holdings/holdings-domain.js?v=8",
  "./finance/holdings/holdings-store.js?v=4",
  "./finance/holdings/holdings-cloud-sync.js?v=6",
  "./finance/holdings/holdings-quotes.js?v=5",
  "./finance/holdings/holdings-ui.js?v=12",
  "./finance/goals/p3-goals-ui.js?v=1",
  "./finance/goals/p5-goals-ui.js?v=2",
  "./finance/goals/p6-browser-client.js?v=1",
  "./finance/pages/home.js?v=79"
 ],
 "knowledge": [
  "./knowledge/domain/knowledge-model.js?v=16",
  "./knowledge/domain/knowledge-serializer.js?v=17",
  "./knowledge/data/local-knowledge-adapter.js?v=16",
  "./knowledge/data/vault-knowledge-adapter.js?v=16",
  "./knowledge/services/knowledge-service.js?v=16",
  "./library/library-extract.js?v=2",
  "./library/library-device.js?v=1",
  "./library/library-computer.js?v=1",
  "./library/library-store.js?v=4",
  "./library/library-work.js?v=1",
  "./library/library-home.js?v=6",
  "./knowledge/pages/knowledge-home.js?v=18",
  "./knowledge/pages/knowledge-editor.js?v=17"
 ],
 "engineering": [
  "./engineering/core/module-registry.js?v=1",
  "./engineering/core/module-entity-registry.js?v=1",
  "./engineering/core/project-model.js?v=2",
  "./engineering/storage/engineering-db.js?v=14",
  "./engineering/core/projects/project-validator.js?v=1",
  "./engineering/core/projects/project-repository.js?v=1",
  "./engineering/core/projects/project-service.js?v=1",
  "./engineering/core/calculation/formula-validator.js?v=1",
  "./engineering/core/calculation/formula-pack.js?v=1",
  "./engineering/core/calculation/formula-registry.js?v=1",
  "./engineering/core/calculation/input-validator.js?v=1",
  "./engineering/core/calculation/unit-converter.js?v=1",
  "./engineering/core/calculation/rounding-policy.js?v=1",
  "./engineering/core/calculation/calculation-result.js?v=1",
  "./engineering/core/calculation/calculation-record.js?v=1",
  "./engineering/core/calculation/calculation-engine.js?v=1",
  "./engineering/storage/calculation-repository.js?v=1",
  "./engineering/core/project-data/project-data-utils.js?v=1",
  "./engineering/core/project-data/measurement-model.js?v=1",
  "./engineering/core/project-data/note-model.js?v=1",
  "./engineering/core/project-data/attachment-model.js?v=1",
  "./engineering/core/project-data/project-record-model.js?v=1",
  "./engineering/storage/project-data-repository.js?v=1",
  "./engineering/storage/measurement-repository.js?v=1",
  "./engineering/storage/note-repository.js?v=1",
  "./engineering/storage/attachment-repository.js?v=1",
  "./engineering/storage/project-record-repository.js?v=1",
  "./engineering/storage/attachment-storage-adapter.js?v=1",
  "./engineering/core/project-data/project-data-service.js?v=1",
  "./engineering/parametric/template-validator.js?v=1",
  "./engineering/parametric/template-registry.js?v=1",
  "./engineering/parametric/parameter-validator.js?v=1",
  "./engineering/parametric/derived-model.js?v=1",
  "./engineering/parametric/design-model.js?v=1",
  "./engineering/storage/design-repository.js?v=1",
  "./engineering/core/bom/bom-model.js?v=1",
  "./engineering/core/bom/bom-service.js?v=1",
  "./engineering/core/quotes/price-model.js?v=1",
  "./engineering/core/quotes/quote-model.js?v=1",
  "./engineering/core/quotes/quote-service.js?v=1",
  "./engineering/core/quotes/quote-publisher.js?v=1",
  "./engineering/storage/bom-repository.js?v=1",
  "./engineering/storage/price-repository.js?v=1",
  "./engineering/storage/quote-repository.js?v=1",
  "./engineering/core/workflow/project-member-model.js?v=1",
  "./engineering/core/workflow/task-model.js?v=1",
  "./engineering/core/workflow/task-review-model.js?v=1",
  "./engineering/core/workflow/workflow-event-model.js?v=1",
  "./engineering/core/workflow/task-state-machine.js?v=1",
  "./engineering/storage/workflow-repository.js?v=1",
  "./engineering/storage/project-member-repository.js?v=1",
  "./engineering/storage/task-repository.js?v=1",
  "./engineering/storage/task-review-repository.js?v=1",
  "./engineering/storage/workflow-event-repository.js?v=1",
  "./engineering/core/workflow/workflow-service.js?v=1",
  "./engineering/ai/contracts/ai-action-proposal.js?v=1",
  "./engineering/ai/contracts/ai-draft.js?v=1",
  "./engineering/ai/contracts/ai-action.js?v=1",
  "./engineering/ai/contracts/ai-event.js?v=1",
  "./engineering/storage/ai-repository.js?v=1",
  "./engineering/storage/ai-draft-repository.js?v=1",
  "./engineering/storage/ai-action-repository.js?v=1",
  "./engineering/storage/ai-event-repository.js?v=1",
  "./engineering/ai/validation/schema-validator.js?v=1",
  "./engineering/ai/validation/domain-validator.js?v=1",
  "./engineering/ai/actions/action-registry.js?v=1",
  "./engineering/ai/providers/provider-adapter.js?v=1",
  "./engineering/ai/context/engineering-ai-context.js?v=1",
  "./engineering/ai/actions/execution-adapter.js?v=1",
  "./engineering/ai/engineering-ai-service.js?v=1",
  "./engineering/sync/data-classification.js?v=1",
  "./engineering/sync/sync-contracts.js?v=1",
  "./engineering/sync/retry-policy.js?v=1",
  "./engineering/storage/sync-outbox-repository.js?v=1",
  "./engineering/storage/sync-state-repository.js?v=1",
  "./engineering/storage/sync-conflict-repository.js?v=1",
  "./engineering/storage/sync-receipt-repository.js?v=1",
  "./engineering/storage/sync-audit-repository.js?v=1",
  "./engineering/sync/sync-audit.js?v=1",
  "./engineering/sync/tombstone-policy.js?v=1",
  "./engineering/sync/conflict-service.js?v=1",
  "./engineering/sync/sync-checkpoint.js?v=1",
  "./engineering/sync/adapters/local-sync-adapter.js?v=1",
  "./engineering/sync/adapters/domain-apply-adapter.js?v=1",
  "./engineering/sync/outbox-service.js?v=1",
  "./engineering/sync/inbox-service.js?v=1",
  "./engineering/sync/attachments/attachment-sync-service.js?v=1",
  "./engineering/sync/sync-service.js?v=1",
  "./engineering/parametric/design-service.js?v=1",
  "./engineering/formulas/demo/rectangle-area.js?v=1",
  "./engineering/formulas/demo/demo-formula-pack.js?v=1",
  "./engineering/modules/woodworking/formulas/board-area.js?v=1",
  "./engineering/modules/woodworking/formulas/board-quantity.js?v=1",
  "./engineering/modules/woodworking/formulas/waste-factor.js?v=1",
  "./engineering/modules/woodworking/formulas/timber-weight.js?v=1",
  "./engineering/modules/woodworking/formulas/slope-angle.js?v=1",
  "./engineering/modules/woodworking/formula-pack.js?v=1",
  "./engineering/modules/supervision/checklists/site-inspection-checklist.js?v=1",
  "./engineering/modules/supervision/inspections/inspection-model.js?v=1",
  "./engineering/modules/supervision/inspections/inspection-workflow-models.js?v=1",
  "./engineering/modules/supervision/defects/defect-model.js?v=2",
  "./engineering/modules/supervision/defects/defect-workflow-models.js?v=1",
  "./engineering/modules/supervision/defects/defect-attachment-reference-guard.js?v=1",
  "./engineering/modules/supervision/defects/defect-workflow-service.js?v=1",
  "./engineering/modules/supervision/daily-records/daily-record-models.js?v=1",
  "./engineering/modules/supervision/daily-records/daily-record-service.js?v=1",
  "./engineering/modules/supervision/document-control/document-control-models.js?v=1",
  "./engineering/modules/supervision/document-control/document-control-service.js?v=1",
  "./engineering/modules/supervision/foundation-models.js?v=1",
  "./engineering/modules/supervision/storage/supervision-repository.js?v=1",
  "./engineering/modules/supervision/supervision-service.js?v=1",
  "./engineering/modules/supervision/formulas/gradient-percent.js?v=1",
  "./engineering/modules/supervision/formulas/percentage-deviation.js?v=1",
  "./engineering/modules/supervision/formula-pack.js?v=1",
  "./engineering/modules/woodworking/templates/open-box-cabinet.js?v=1",
  "./engineering/modules/woodworking/templates/open-box-cabinet-v1.1.js?v=1",
  "./engineering/modules/woodworking/bom/woodworking-bom-adapter.js?v=1",
  "./engineering/modules/woodworking/rendering/coordinate-system.js?v=1",
  "./engineering/modules/woodworking/rendering/rendering-source.js?v=1",
  "./engineering/modules/woodworking/rendering/rendering-adapter.js?v=1",
  "./engineering/modules/woodworking/rendering/projection-2d.js?v=1",
  "./engineering/modules/woodworking/rendering/svg-renderer.js?v=1",
  "./engineering/modules/woodworking/rendering/scene-model.js?v=1",
  "./engineering/modules/woodworking/rendering/renderer-3d.js?v=1",
  "./engineering/documents/quote-pdf-renderer.js?v=1",
  "./engineering/integration/platform-adapter.js?v=1",
  "./engineering/pages/engineering-home.js?v=13",
  "./engineering/ui/workspace-tabs.js?v=1",
  "./engineering/pages/project-workspace.js?v=19",
  "./engineering/modules/woodworking/module.js?v=3",
  "./engineering/modules/supervision/module.js?v=4",
  "./engineering/engineering.js?v=19"
 ],
 "phoneagent": [
  "./phone-agent/phone-agent.js?v=3"
 ],
 "cad": [
  "./cad/cad-host.js?v=4",
  "./cad/cad-remote-relay.js?v=1"
 ]
};
  const ROUTE_GROUP={finance:"finance",knowledge:"knowledge",library:"knowledge",engineering:"engineering",weave:"weave",phoneagent:"phoneagent",cad:"cad"};
  const pending=new Map();
  const ready=new Set();
  const loadedScripts=new Set();
  const runningScripts=new Map();
  const preloads=new Map();
  const activators={};
  const PRELOAD_LOOKAHEAD=6;
  function preloadScript(src){
    if(loadedScripts.has(src)||runningScripts.has(src)||preloads.has(src))return;
    const hint=document.createElement("link");
    if(!hint.relList?.supports?.("preload"))return;
    hint.rel="preload";hint.as="script";hint.href=src;
    preloads.set(src,hint);
    document.head.append(hint);
  }
  function loadScript(src){
    if(loadedScripts.has(src))return Promise.resolve();
    if(runningScripts.has(src))return runningScripts.get(src);
    const p=new Promise((resolve,reject)=>{
      const el=document.createElement("script");
      el.src=src;el.async=false;
      function finish(){
        preloads.get(src)?.remove();
        preloads.delete(src);
      }
      el.onload=()=>{finish();loadedScripts.add(src);resolve();};
      el.onerror=()=>{finish();el.remove();reject(new Error("載入失敗："+src));};
      document.head.append(el);
    }).finally(()=>runningScripts.delete(src));
    runningScripts.set(src,p);
    return p;
  }
  async function loadScripts(list){
    for(let i=0;i<list.length;i++){
      // 先平行抓後續檔案，但前置失敗時不得執行依賴它的程式。
      for(let j=i+1;j<Math.min(list.length,i+1+PRELOAD_LOOKAHEAD);j++)preloadScript(list[j]);
      await loadScript(list[i]);
    }
  }
  function ensure(group){
    if(!GROUPS[group])return Promise.resolve();
    if(!pending.has(group)){
      pending.set(group,loadScripts(GROUPS[group]).then(()=>{activators[group]?.();ready.add(group);}).catch(error=>{pending.delete(group);throw error;}));
    }
    return pending.get(group);
  }
  window.LizhiLoader=Object.freeze({
    groupFor:route=>ROUTE_GROUP[route]||null,
    isReady:group=>!group||ready.has(group),
    ensure,
    register:(group,fn)=>{activators[group]=fn;},
    groups:()=>Object.keys(GROUPS)
  });
})();
