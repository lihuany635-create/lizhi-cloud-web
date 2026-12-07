// Candidate integration for the ORIGINAL Site Worker. No new Site, endpoint or credentials.
// Append to its existing discovery list and run this validator for the five new names.
import {FINANCE_SITE_TOOLS,FINANCE_CLOUD_TOOLS} from "../../supabase/functions/lizhi-finance-site-mcp/site-contract.mjs";
import {FINANCE_BUDGET_TOOLS} from "../../supabase/functions/lizhi-finance-site-mcp/finance-budget-contract.mjs";
import {GOALS_CANDIDATE_MCP} from "../../supabase/functions/lizhi-finance-site-mcp/finance-goals-p5-edge.mjs";
import {FINANCE_HOLDINGS_TOOLS,validateFinanceHoldingsTool} from "../../supabase/functions/lizhi-finance-site-mcp/finance-holdings-site-contract.mjs";
import {FINANCE_HOLDING_WRITE_TOOLS,validateFinanceHoldingWrite} from "../../supabase/functions/lizhi-finance-site-mcp/finance-holdings-write-contract.mjs";
export const ORIGINAL_FINANCE_15=Object.freeze([...FINANCE_SITE_TOOLS,...FINANCE_CLOUD_TOOLS,...FINANCE_BUDGET_TOOLS,...GOALS_CANDIDATE_MCP]);
export const HOLDINGS_ADDITIONS=Object.freeze([...FINANCE_HOLDINGS_TOOLS,...FINANCE_HOLDING_WRITE_TOOLS]);
export const FINANCE_CANDIDATE_20=Object.freeze([...ORIGINAL_FINANCE_15,...HOLDINGS_ADDITIONS]);
export function appendHoldingsCandidateTools(existing){
 if(!Array.isArray(existing)||![15,17,20].includes(existing.length)||JSON.stringify(existing)!==JSON.stringify(FINANCE_CANDIDATE_20.slice(0,existing.length)))
  throw new Error("FINANCE_BASE_CONTRACT_MISMATCH");
 return [...FINANCE_CANDIDATE_20];
}
export function validateHoldingsSiteCall(name,args){
 return FINANCE_HOLDING_WRITE_TOOLS.some(t=>t.name===name)?validateFinanceHoldingWrite(name,args):validateFinanceHoldingsTool(name,args);
}
