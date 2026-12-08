// Read-only candidate planner. Never changes any account or holding.
// Two separate account writes cannot atomically guard concurrent holding edits: execution is deliberately excluded.
const fail=code=>{throw Object.assign(new Error(code),{code})};
export async function planLegacyUsAccountMigration({call,accountId,expectedVersion,expectedHoldings,now=Date.now()}){
 if(typeof call!=='function'||!accountId||!Number.isSafeInteger(expectedVersion)||expectedVersion<1||!Array.isArray(expectedHoldings)||!expectedHoldings.length||new Set(expectedHoldings.map(h=>h.id)).size!==expectedHoldings.length)fail('US_MIGRATION_INVALID_REQUEST');
 const accounts=await call('finance_account_list',{state:'all'}),report=await call('finance_holdings',{market:'US'});
 const account=accounts?.accounts?.find(a=>a.id===accountId);
 if(!account||account.name!=='美股(略算)'||account.version!==expectedVersion||account.state!=='active'||account.currency!=='TWD'||account.balance!==90704)fail('US_MIGRATION_ACCOUNT_CHANGED');
 const fresh=iso=>{const t=Date.parse(iso);return Number.isFinite(t)&&t<=now+300000&&now-t<=5*86400000};
 const rows=report?.holdings;
 if(!Array.isArray(rows)||rows.length!==expectedHoldings.length||rows.some(h=>{
  const expected=expectedHoldings.find(e=>e.id===h.id),fx=h.usd_twd;
  return !expected||h.code!==expected.code||h.shares!==expected.shares||h.version!==expected.version||!h.code?.startsWith('US:')||!Number.isSafeInteger(h.version)||!(h.shares>0)||!(h.native_market_value>0)||!(h.market_value>0)||h.price_source!=='regular_market'||!fresh(h.quoted_at)||fx?.pair!=='USD/TWD'||fx.source!=='yahoo-finance'||!(fx.rate>=10&&fx.rate<=100)||!fresh(fx.at)||fx.stale===true||h.stale===true;
 })||report.quote_status!=='ok'||report.totals?.partial_valuation!==false||!(report.totals?.complete_market_value>0))fail('US_MIGRATION_VALUATION_NOT_READY');
 return {status:'plan_only',account_id:accountId,expected_version:expectedVersion,holding_manifest:expectedHoldings,
  actions:['exclude_from_assets','archive'],protected_account_ids:accounts.accounts.filter(a=>a.name==='美金(略算)').map(a=>a.id),
  writes_performed:0,requires_deployment_approval:true,requires_atomic_revalidation:true,
  note:'正式操作前須原子鎖定並重核持股manifest與帳戶版本；本規劃結果不可當作之後執行的有效憑證。'};
}
