// P2 CANDIDATE: two READ-ONLY holdings tools appended to the existing private Finance Site.
// No owner/user id in any schema (the Edge uses its fixed, verified owner). No writes, no trading.
const object=(props={},required=[])=>({type:"object",properties:props,required,additionalProperties:false});
const CODE="^[0-9]{4,6}[A-Za-z]?$";
export const FINANCE_HOLDINGS_TOOLS=Object.freeze([
  {name:"finance_holdings",
    description:"Read the owner's synced Taiwan and U.S. holdings. Taiwan values use TWSE/TPEx quotes; U.S. values use the latest saved AI reference valuation with sources and times. Missing or stale data is excluded and marked partial. Read-only; not investment advice.",
    inputSchema:object(),annotations:{readOnlyHint:true,openWorldHint:true}},
  {name:"finance_stock_quotes",
    description:"Look up live TWSE/TPEx quotes for 1-10 Taiwan symbols (e.g. 2330, 0050, 00679B). Public market data, may be delayed a few seconds; outside trading hours shows the last trade or previous close. Read-only.",
    inputSchema:object({codes:{type:"array",minItems:1,maxItems:10,uniqueItems:true,items:{type:"string",pattern:CODE}}},["codes"]),
    annotations:{readOnlyHint:true,openWorldHint:true}}
]);
const CODE_RE=new RegExp(CODE);
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
export function validateFinanceHoldingsTool(name,args){
  if(!FINANCE_HOLDINGS_TOOLS.some(t=>t.name===name))return {ok:false,code:"HOLDINGS_UNKNOWN_TOOL"};
  if(!obj(args))return {ok:false,code:"HOLDINGS_INVALID_ARGS"};
  const keys=Object.keys(args);
  if(name==="finance_holdings")return keys.length?{ok:false,code:"HOLDINGS_INVALID_ARGS"}:{ok:true,args:{}};
  if(keys.some(k=>k!=="codes")||!Array.isArray(args.codes)||args.codes.length<1||args.codes.length>10||
     args.codes.some(c=>typeof c!=="string"||!CODE_RE.test(c)))return {ok:false,code:"HOLDINGS_INVALID_ARGS"};
  const codes=args.codes.map(c=>c.toUpperCase());
  if(new Set(codes).size!==codes.length)return {ok:false,code:"HOLDINGS_INVALID_ARGS"};
  return {ok:true,args:{codes}};
}
