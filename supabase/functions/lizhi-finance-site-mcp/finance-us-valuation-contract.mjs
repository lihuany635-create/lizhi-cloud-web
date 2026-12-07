// Owner identity and quotes come from the server. No external valuation numbers accepted.
export const US_VALUATION_TOOL=Object.freeze({
 name:"finance_us_valuation_refresh",
 description:"Only when the owner explicitly asks to refresh and save U.S. valuation: use finance_holdings to identify the exact US: holding and its version, then call once per specified holding. Fetch the latest available stock quote and USD/TWD, save only the reference valuation, and verify readback. Never changes shares, cost, ledger or funds. Missing data leaves the previous valuation untouched. A read-only question never authorizes this tool.",
 inputSchema:{type:"object",properties:{
   holding_id:{type:"string",minLength:1,maxLength:160},
   expected_version:{type:"integer",minimum:1,maximum:9007199254740990}
 },required:["holding_id","expected_version"],additionalProperties:false},
 annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false}
});
export function validateUsValuation(args){
 if(!args||typeof args!=="object"||Array.isArray(args)||Object.keys(args).length!==2
  ||typeof args.holding_id!=="string"||!args.holding_id.trim()||args.holding_id.length>160||/[\x00-\x1f]/.test(args.holding_id)
  ||!Number.isSafeInteger(args.expected_version)||args.expected_version<1||args.expected_version>9007199254740990)
  return {ok:false,code:"VALUATION_INVALID_ARGS"};
 return {ok:true,args:{holding_id:args.holding_id,expected_version:args.expected_version}};
}
