const CACHE="lizhi-cloud-v184-imagegraph-candidate";
const FILES=[
  "production/ai-workbench.js?v=3",
  // Frontend for the existing protected Supabase usage route.
  "usage-monitor/?v=1",
  "usage-monitor/monitor.css",
  "usage-monitor/monitor.js",
  "usage-monitor/monitor-core.mjs",
  // BEGIN IMAGE GRAPH ASSETS
  "image-graph/?v=36",
  "image-graph/account-ui.mjs?v=36",
  "image-graph/api-transport.mjs?v=36",
  "image-graph/app.mjs?v=cloud1",
  "image-graph/asset-actions.mjs?v=36",
  "image-graph/asset-folders.mjs?v=cloud1",
  "image-graph/asset-kinds.mjs?v=36",
  "image-graph/bridge-client.mjs?v=36",
  "image-graph/bridge-navigation.mjs",
  "image-graph/bridge-protocol.mjs?v=36",
  "image-graph/cloud-candidates.mjs?v=36",
  "image-graph/cloud-canvas-mutations.mjs",
  "image-graph/cloud-project-store.mjs?v=cloud1",
  "image-graph/cloud.mjs",
  "image-graph/core.mjs?v=36",
  "image-graph/core.mjs?v=cloud1",
  "image-graph/device-folder-ui.mjs?v=36",
  "image-graph/device-folder.mjs?v=36",
  "image-graph/google-drive.mjs",
  "image-graph/handoff.mjs?v=36",
  "image-graph/image-input.mjs?v=36",
  "image-graph/index.html",
  "image-graph/integration-projects.mjs?v=36",
  "image-graph/integration-ui.mjs?v=36",
  "image-graph/limits.mjs?v=36",
  "image-graph/original-storage-ui.mjs?v=36",
  "image-graph/original-store.mjs?v=cloud1",
  "image-graph/project-backup.mjs?v=36",
  "image-graph/project-store.mjs?v=36",
  "image-graph/returned-images.mjs?v=36",
  "image-graph/runtime-config.mjs?v=36",
  "image-graph/settings-status.mjs?v=cloud1",
  "image-graph/source-folder-ui.mjs?v=36",
  "image-graph/source-folders.mjs?v=36",
  "image-graph/source-read.mjs?v=36",
  "image-graph/source-thumbs.mjs?v=36",
  "image-graph/style.css?v=cloud1",
  "image-graph/task-actions.mjs?v=36",
  "image-graph/task-ui.mjs?v=cloud1",
  "image-graph/workspace-ui.mjs?v=36",
  "image-graph/source-manifest.json",
  // END IMAGE GRAPH ASSETS
  "","index.html","styles.css?v=15","theme.css?v=15","study.css?v=18","chat.css?v=15",
  "knowledge-weaving.css?v=20","finance/styles/home.css?v=64","finance/budget/budget-ui.css?v=2","finance/holdings/holdings-ui.css?v=5","workspace-ui.css?v=35","engineering/engineering.css?v=10","engineering/sync/sync.css?v=1","engineering/modules/supervision/supervision.css?v=1",
  "supabase-config.js?v=2","auth.js?v=9","home-stage/home-stage.css?v=3","home-stage/characters.js?v=4","home-stage/stage.js?v=4","sync.js?v=1","cloud-chat.js?v=18",
  "knowledge-weaving-validator.js?v=20","knowledge-weaving.js?v=20",
  "finance/domain/finance-domain.js?v=33","finance/domain/backup.js?v=32",
  "finance/storage/finance-db.js?v=48","finance/ui-model.js?v=31",
  "finance/domain/finance-transaction-template.js?v=1","finance/parsers/finance-amount-parser.js?v=2",
  "finance/parsers/finance-date-parser.js?v=1","finance/rules/account-aliases.js?v=1",
  "finance/rules/card-aliases.js?v=1","finance/rules/merchant-rules.js?v=1",
  "finance/rules/category-rules.js?v=1","finance/rules/transaction-keywords.js?v=1",
  "finance/domain/finance-rule-engine.js?v=1","finance/rule-memory/finance-rule-memory.js?v=1","finance/rule-memory/finance-rule-memory-store.js?v=1","finance/rule-memory/finance-rule-memory-sync.js?v=1","finance/ai/finance-ai-context.js?v=3",
  "finance/ai/finance-ai-prompt.js?v=1","finance/ai/finance-ai-output-guard.js?v=1",
  "finance/ai/finance-ai-gateway-connector.js?v=2","finance/remote/finance-ai-host-id.js?v=1",
  "finance/remote/finance-ai-job-store.js?v=2","finance/remote/finance-ai-job-connector.js?v=2",
  "finance/remote/finance-ai-host.js?v=3","finance/remote/finance-ai-host-launcher.js?v=1","finance/ai/finance-small-model-parser.js?v=4",
  "finance/domain/finance-ai-draft.js?v=54","finance/domain/finance-entity-resolver.js?v=1",
  "finance/domain/finance-draft-validator.js?v=1","finance/domain/finance-commit-payload.js?v=1",
  "finance/domain/finance-commit-controller.js?v=1","finance/voice/finance-voice-input.js?v=1",
  "finance/advanced-voice/finance-command-router.js?v=1","finance/advanced-voice/finance-multi-transaction-parser.js?v=1","finance/advanced-voice/finance-session-context.js?v=1","finance/advanced-voice/finance-ledger-query.js?v=1","finance/advanced-voice/finance-review-basket.js?v=1",
  "finance/styles/home.css?v=64","finance/pages/home.js?v=79",
  "finance/goals/p3-goals.css?v=1","finance/goals/p5-goals.css?v=1","finance/goals/p3-goals-ui.js?v=1","finance/goals/p5-goals-ui.js?v=2","finance/goals/p6-browser-client.js?v=1",
  "finance/sync/finance-sync-store.js?v=2","finance/sync/finance-sync.js?v=3","finance/budget/budget-domain.js?v=2","finance/budget/budget-owner.js?v=1","finance/budget/budget-local-store.js?v=2","finance/budget/budget-cloud-store.js?v=1","finance/budget/budget-defaults.js?v=1","finance/budget/budget-sync.js?v=1","finance/budget/budget-ui.js?v=3","finance/holdings/holdings-domain.js?v=8","finance/holdings/holdings-store.js?v=4","finance/holdings/holdings-cloud-sync.js?v=6","finance/holdings/holdings-quotes.js?v=5","finance/holdings/holdings-ui.js?v=12",
  "engineering/storage/engineering-db.js?v=14","engineering/core/module-entity-registry.js?v=1","engineering/sync/data-classification.js?v=1","engineering/sync/sync-contracts.js?v=1","engineering/sync/retry-policy.js?v=1","engineering/storage/sync-outbox-repository.js?v=1","engineering/storage/sync-state-repository.js?v=1","engineering/storage/sync-conflict-repository.js?v=1","engineering/storage/sync-receipt-repository.js?v=1","engineering/storage/sync-audit-repository.js?v=1","engineering/sync/sync-audit.js?v=1","engineering/sync/tombstone-policy.js?v=1","engineering/sync/conflict-service.js?v=1","engineering/sync/sync-checkpoint.js?v=1","engineering/sync/adapters/local-sync-adapter.js?v=1","engineering/sync/adapters/domain-apply-adapter.js?v=1","engineering/sync/outbox-service.js?v=1","engineering/sync/inbox-service.js?v=1","engineering/sync/attachments/attachment-sync-service.js?v=1","engineering/sync/sync-service.js?v=1","engineering/modules/supervision/checklists/site-inspection-checklist.js?v=1","engineering/modules/supervision/inspections/inspection-model.js?v=1","engineering/modules/supervision/inspections/inspection-workflow-models.js?v=1","engineering/modules/supervision/defects/defect-model.js?v=2","engineering/modules/supervision/defects/defect-workflow-models.js?v=1","engineering/modules/supervision/defects/defect-attachment-reference-guard.js?v=1","engineering/modules/supervision/defects/defect-workflow-service.js?v=1","engineering/modules/supervision/daily-records/daily-record-models.js?v=1","engineering/modules/supervision/daily-records/daily-record-service.js?v=1","engineering/modules/supervision/document-control/document-control-models.js?v=1","engineering/modules/supervision/document-control/document-control-service.js?v=1","engineering/modules/supervision/foundation-models.js?v=1","engineering/modules/supervision/storage/supervision-repository.js?v=1","engineering/modules/supervision/supervision-service.js?v=1","engineering/modules/supervision/formulas/gradient-percent.js?v=1","engineering/modules/supervision/formulas/percentage-deviation.js?v=1","engineering/modules/supervision/formula-pack.js?v=1","engineering/modules/supervision/module.js?v=4","engineering/pages/project-workspace.js?v=19","engineering/ui/workspace-tabs.js?v=1","engineering/ui/eng2.css?v=1","engineering/engineering.js?v=19","workspace-ui.js?v=45","phone-agent/phone-agent.js?v=3","loader.js?v=19","app.js?v=98","dual-ai/dual-ai.js?v=4","dual-ai/dual-ai.css?v=1","ai-center/ai-center.css?v=1","ai-center/ai-center.js?v=1",
  "cad/cad.css?v=2","cad/cad-host.js?v=4","cad/cad-remote-relay.js?v=1","library/library.css?v=5","library/library-extract.js?v=2","library/library-device.js?v=1","library/library-store.js?v=4","library/library-work.js?v=1","library/library-home.js?v=6","knowledge/pages/knowledge-home.js?v=18",
  "schemas/weaving-proposal.schema.json","manifest.webmanifest","media-manifest.json",
  "a4-editor/?v=14","a4-editor/index.html","a4-editor/styles.css?v=14",
  "a4-editor/app.js?v=14","a4-editor/docx-builder.js?v=14",
  "licut/?v=2","licut/index.html","licut/manifest.webmanifest","licut/icon-192.png",
  "model-viewer/?v=21","model-viewer/index.html"
].map(file=>new URL(file,self.registration.scope).href);
self.addEventListener("install",event=>{
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll([...new Set(FILES)])));
});
self.addEventListener("activate",event=>event.waitUntil(Promise.all([caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))),self.clients.claim()])));
self.addEventListener("fetch",event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=="GET"||url.origin!==self.location.origin||url.pathname.endsWith("/upload-status.json"))return;
  if(event.request.headers.has("range"))return;
  event.respondWith(fetch(event.request,event.request.mode==="navigate"?{cache:"no-cache"}:undefined).then(response=>{if(response.ok){const copy=response.clone();event.waitUntil(caches.open(CACHE).then(cache=>cache.put(event.request,copy)).catch(()=>{}));}return response;}).catch(async()=>await caches.match(event.request)||(event.request.mode==="navigate"?await caches.match(new URL("index.html",self.registration.scope).href):null)||new Response("離線且尚未快取此內容",{status:503})));
});
