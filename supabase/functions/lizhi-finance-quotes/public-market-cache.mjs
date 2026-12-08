// Bounded batch of public market data only. No owner data, quantity, cost, token or private note.
export function publicMarketCache(db){
 if(!db)return null;
 return {
  async loadMany(codes){const r=await db.from('lizhi_finance_public_market_cache').select('symbol,payload').in('symbol',codes).limit(201).abortSignal(AbortSignal.timeout(2500));if(r.error)throw Error('MARKET_CACHE_READ_FAILED');return Object.fromEntries((r.data||[]).map(r=>[r.symbol,r.payload]))},
  async saveMany(rows){const r=await db.rpc('lizhi_finance_public_market_cache_batch',{p_rows:rows}).abortSignal(AbortSignal.timeout(2500));if(r.error)throw Error('MARKET_CACHE_WRITE_FAILED')}
 };
}
