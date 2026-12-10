# ImageGraph cloud candidate — 2026-12-10

Candidate development only. Original Site `appgprj_6ad4d09f2f7c8191b7181766b0ac30f5`, source baseline `955d57af22076a8c84020e358501d4ed417fc686`. No Site, database, audience, OAuth scope or paid provider was created. This commit has not been deployed.

## Architecture and contracts

- Original BUCKET binding, separate owner-hashed `image-graph/cloud-v2/` namespace. Legacy `image-graph/v1/` handoff data and six MCP tools remain intact. `/api/cloud` remains disabled.
- One R2 project document contains graph, immutable image versions, fixed runs, durable request receipts, audit and editable snapshots. Conditional PUT is the transaction boundary. Competing requests cannot partially commit graph changes. Image blobs are content addressed; unsuccessful transactions can leave unreferenced private blobs, never an acknowledged partial graph. Garbage collection is deliberately absent.
- `expected_revision`, `request_id`, payload digest, ETag CAS, write/readback verification. Successful uncertain-outcome requests are replayed using the SAME request_id; a different payload is rejected. Do not blindly resubmit with a new id.
- Trusted Sites identity headers plus server-side owner pin; no client owner selector. Missing pin fails closed. Production needs `IMAGEGRAPH_OWNER_USER_ID` and/or `IMAGEGRAPH_OWNER_EMAIL` set through authorized Site configuration. Neither identity value nor any credential is committed.
- Private image API is authenticated, same owner namespace, no public URL. MIME, byte size and SHA-256 are checked. Download URLs and OAuth credentials are not persisted in project state.
- Limits: 2 MiB project document including receipts/history, 2,000 permanent receipts per project, last 12 editable snapshots, 40 canvas nodes, 100 edges, 200 classification folders, 500 total active/trash runs, 10 MiB/image and 8 references/24 MiB per generated spec. Exhaustion rejects explicitly, never silently truncates. These are deliberate candidate limits and need capacity planning before large production use.

## MCP and web

31 added tools (37 with original six): projects create/read/update/copy/archive; full graph and batch node/edge/spec edits; camera/groups; atomic nested classification folders and moves; assets metadata/version/archive; private image reads; fixed spec/hash; prepared generation runs/cancel/resume/trash/restore; real candidate file return; AI quality reviews; draft continuity; author-approved promotion; Drive file readback association; history restore.

Web `?mode=cloud` and MCP share the same core. Browser saves cannot overwrite run history or image versions. Explicit refresh reloads MCP changes; there is no background subscription. Cloud open/upload/edit/run/review/copy do not require device handles or IndexedDB. `?mode=local` preserves existing device functions. Embedded GitHub frontend cloud link opens the original Site as authority; it does not create a second backend.

Human review is separate from AI review. Generic HTTP/MCP cannot invoke author review. The owner web endpoint requires same-origin browser headers and trusted identity. This relies on Sites correctly replacing/authenticating identity headers; real hosted header-forgery and cross-account acceptance still need testing. AI review is not a human decision. Historical copied tasks are read-only; create a new task from the copied canvas to continue. Candidate archival preserves original bytes and history; it is reversible through MCP. Formal promotion requires the owner web decision.

## Drive and engines

Default approved root: existing private 映構 folder. Connector-assisted flow works as composition: Drive connector searches/reads actual bytes; native file transport imports a private snapshot with Drive ID; ChatGPT reads the fixed spec/reference images and invokes its available native engine; returns original image; Drive connector uploads it privately; readback bytes verify the export association. OAuth from the ChatGPT connector is NOT transferred to this backend.

Optional backend refresh-token adapter is implemented and fixture-tested for scope/version/revocation. It is NOT configured or live-authorized. No new sensitive permission is requested. Backend search currently lists direct children; recursive discovery uses the existing Drive connector. Backend Drive upload is not implemented: `imagegraph_link_drive_file` only verifies a connector-assisted export. Native hosted `fileParams` transfer awaits deployment acceptance.

OpenArt model/form/credit information was read only. No paid request or credit use. Runs in `prepared`/`awaiting_import` never mean generation happened; no fake outputs. Native ChatGPT generated three actual chained images in the private isolated acceptance. No automatic autonomous scheduler is added: a conversation agent orchestrates authorized connectors while the user's devices may be off.

## Validation and boundaries

- `node --test tests/*.test.mjs`: 379 PASS, 0 FAIL (includes original six/tool compatibility, legacy local workflows, auth fixtures, cross-owner namespace isolation, revision/idempotency races, invalid/missing image, uncertain commit recovery, rollback, candidate guards, nested folders, copies and raw upload).
- TypeScript `--noEmit`: PASS. Official Sites build: PASS.
- Actual Miniflare R2 persisted across runtime restart, CAS and receipts: PASS. This is real local R2 behavior, not a live production bucket check.
- Actual app entry with simulated DOM + candidate HTTP/MCP: PASS, no device picker/IndexedDB calls; web author decision/promote, nested folder and copy paths exercised. This is not rendered browser QA.
- Three real private Drive source images were read; three real native images generated in sequence and saved privately to Drive. All three downloaded originals matched their generation SHA-256. Candidate MCP JSON-RPC and HTTP project JSON matched. Private images/IDs/project state are excluded from public source.
- Rendered browser QA BLOCKED: Chromium launcher exists but browser executable is missing; download was blocked by network. Optional `scripts/imagegraph-browser-qa.mjs` is provided for an environment with an installed trusted Playwright/browser. No browser PASS or screenshot is claimed.
- Hosted new MCP registration/auth/file transport, cross-account/source-bypass tests, and live web visual equivalence remain NOT_TESTED. Author approval of the three real images remains pending. OpenArt paid E2E NOT_TESTED. Independent security review NOT_DONE; developer self-review and negative tests are not represented as independent review.

## Migration, deployment and rollback

Never enable cloud mode as a migration of existing local projects. First export/retain local backup plus originals; inventory source asset/run/version hashes; import into a NEW isolated cloud project; verify counts, graph and original-byte hashes; retain both before changing the production entry. Automatic backup import into cloud is intentionally refused pending that migration implementation and acceptance. Existing local/legacy functions remain accessible unchanged. Production R2 full inventory and existing local-project migration are not completed.

Do not merge/publish without owner's approval. Before publishing: review patch against exact baseline, validate original audience, configure owner pin, resolve browser/security gates and preserve current v39. Existing deployment binding, credentials, legacy prefix and Site URL must remain unchanged. Apply the source commit/patch only to this Site. Approve any formal configuration or deployment explicitly; no broad OAuth scope or OpenArt spend is part of this request.

After authorized deployment, test new hosted tools and true native file transport with an isolated project, compare web display to MCP, test anonymous/other-owner/forged identity and revoked credentials, check old six tools. Stop on mismatch. Roll back to prior Site v39/source baseline; keep cloud-v2 objects for investigation, do not delete or rewrite legacy/local data. Source rollback must not be treated as data rollback. Restore editable canvas with `imagegraph_restore_version` only; it deliberately preserves current immutable versions, runs and author decisions.

P0 inventory/migration PARTIAL; P1 candidate core PASS; P2 connector-assisted real read/write PASS with optional OAuth NOT_TESTED; P3 31 tools candidate PASS/hosted NOT_TESTED; P4 fixed specs/hash PASS; P5 native chain PASS/OpenArt read-only only; P6 candidate/history/AI review PASS/author real approval pending; P7 shared authority/entry integration PASS/rendered production pending; P8 isolated data/real-image chain PASS, full hosted/no-device acceptance NOT_COMPLETE.

## PR regression follow-up

Initial PR CI caught an invalid Service Worker cache suffix introduced by this candidate. Restored the repository numeric contract at v184, and updated the pre-existing exact-v183 Finance fixture to guard against regression below v183. No Finance product code changed. Extended portal checks: 14 PASS. Full Finance Node regression: 670 PASS. These are local results; hosted PR run status is checked separately.
