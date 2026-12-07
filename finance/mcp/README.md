# 立之理財管家 ChatGPT MCP (v0.2)

Backend: `supabase/functions/lizhi-finance-mcp/index.ts`

## Data and trust boundary

* The source of truth for device interactions is the existing Finance IndexedDB.
* This MCP reads the four synchronized data types from `lizhi_finance_records` and clearly labels the cloud snapshot as potentially stale.
* Existing third-party OAuth-denying RLS policies on `lizhi_finance_records` are **not changed**.
* The middleware verifies a Supabase OAuth user JWT and retrieves its verified UID. The internal service-role client only uses `SELECT` with `user_id=verifiedUID`, never a caller-provided UID. No service key is sent to ChatGPT or placed in the Plugin manifest.
* Ledger tools are exclusively `finance_status`, `finance_accounts`, `finance_cards`, `finance_month_summary`, `finance_recent_transactions`.
* v0.2 adds two read-only holdings tools (`openWorldHint: true` because they call the public TWSE quote endpoint):
  * `finance_holdings` — owner-scoped `SELECT` on `lizhi_finance_holdings` (`deleted_at is null`, max 200 rows), live quotes, market value, unrealized P/L after estimated sell fee/tax, day change, weights. Local notes never reach the cloud. Fee discount is a device setting and is NOT applied here (full 0.1425%).
  * `finance_stock_quotes({codes})` — up to 10 TWSE/TPEx codes, public quote fields only.
  * Logic lives in `supabase/functions/_shared/finance-holdings-mcp.mjs`; P/L math in `_shared/finance-holdings-math.mjs` mirrors `finance/holdings/holdings-domain.js` (parity test HMCP-01).
  * Requires migration `20261207120000_lizhi_finance_holdings.sql` (owner RLS + restrictive allowlist, no hard delete). The browser syncs holdings via `finance/holdings/holdings-cloud-sync.js` (newer `updatedAt` wins; soft deletes).
* This version cannot create, change, or delete transactions. A future write-capable version must re-use the existing review/commit path, add idempotency and explicit approval, and have independent security tests.

## Rollout

* The Edge Function was independently deployed to `/functions/v1/lizhi-finance-mcp` on 2026-10-25, initial v0.1.
* The personal ChatGPT plugin `lizhi-finance-readonly` uses OAuth 2.1 / Supabase Auth / DCR, discoverability PRIVATE.
* Do not claim successful user authorization or real ledger reading until the app is connected and the five tools are actually invoked in a newly refreshed ChatGPT conversation.
* Deployment was performed independently from merging this PR; merging is for tracked source history only.

* v0.2 rollout order: apply the holdings migration → open 理財管家 › 持股 while signed in (sync) → redeploy `lizhi-finance-mcp` → refresh the ChatGPT app and call `finance_holdings`. Not done as of 2026-12-07.

## Tests

`node --test tests/finance-mcp-contract.test.mjs tests/finance-holdings-mcp.test.mjs` and `deno check --node-modules-dir=auto supabase/functions/lizhi-finance-mcp/index.ts`.

Timestamp note: `latest_record_updated_at` is the most recent *record edit*, not proof that device sync succeeded; `snapshot_read_at` is the server query time.
