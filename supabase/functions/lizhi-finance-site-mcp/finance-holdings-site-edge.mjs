// P2 CANDIDATE executor for the Site holdings tools. Reuses the shared, tested holdings report
// (same math and fee settings as the web page and the OAuth MCP). Owner comes from the Edge config.
import {holdingsReport,quotesReport} from "../_shared/finance-holdings-mcp.mjs";

const SAFE=new Set(["HOLDINGS_CLOUD_READ_FAILED","HOLDINGS_ROW_LIMIT_EXCEEDED","INVALID_HOLDING_DATA",
  "HOLDINGS_SETTINGS_READ_FAILED","HOLDINGS_SETTINGS_OWNER_MISMATCH","TOO_MANY_CODES"]);

export async function executeFinanceHoldings({db,owner,fetchQuotesImpl},name,args){
  try{
    if(name==="finance_holdings"){
      const report=await holdingsReport({admin:db,uid:owner,market:args.market||"all",...(fetchQuotesImpl?{fetchQuotesImpl}:{})});
      return {...report,source:"supabase_synced_holdings",read_only:true};
    }
    if(name==="finance_stock_quotes")return {...await quotesReport(args.codes,fetchQuotesImpl?{fetchQuotesImpl}:{}),read_only:true};
  }catch(error){
    const code=String(error?.message||error?.code||"");
    throw Object.assign(new Error("holdings"),{code:SAFE.has(code)?code:name==="finance_stock_quotes"?"HOLDINGS_QUOTES_UNAVAILABLE":"HOLDINGS_DEPENDENCY_UNAVAILABLE"});
  }
  throw Object.assign(new Error("holdings"),{code:"HOLDINGS_UNKNOWN_TOOL"});
}
