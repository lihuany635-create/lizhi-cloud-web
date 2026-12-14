// P2 CANDIDATE: two READ-ONLY holdings tools appended to the existing private Finance Site.
// No owner/user id in any schema (the Edge uses its fixed, verified owner). No writes, no trading.
import {canonicalSymbol} from "../lizhi-finance-quotes/automatic-us-quotes.mjs";
const object=(props={},required=[])=>({type:"object",properties:props,required,additionalProperties:false});
const CODE="^(?:(?:[Hh][Kk]:0?[0-9]{1,4}|0?[0-9]{1,4}\\.[Hh][Kk])|[0-9]{4,6}[A-Za-z]?|(?:[Uu][Ss]:)?[A-Za-z][A-Za-z0-9]{0,5}(?:[.-][A-Za-z0-9]{1,2})?)$";
export const FINANCE_HOLDINGS_TOOLS=Object.freeze([
  {name:"finance_holdings",
    description:"Read the owner's synced Taiwan, U.S. and Hong Kong holdings. Taiwan values use TWSE/TPEx quotes; U.S. values automatically use market quotes and USD/TWD with sources and times. HKD-counter Hong Kong holdings use HKD/TWD and pre-fee P/L. Missing or stale data is excluded and marked partial. Read-only; not investment advice.",
    inputSchema:object({market:{type:"string",enum:["all","TW","US","HK"]}}),annotations:{readOnlyHint:true,openWorldHint:true}},
  {name:"finance_stock_quotes",
    description:"Automatically look up latest available Taiwan, U.S. or Hong Kong stock/ETF quotes, plus USD/TWD or HKD/TWD for 1-10 symbols (e.g. 2330, AAPL, 0076.HK). Public market data, may be delayed a few seconds; outside trading hours shows the last trade or previous close. Read-only.",
    inputSchema:object({codes:{type:"array",minItems:1,maxItems:10,uniqueItems:true,items:{type:"string",pattern:CODE}}},["codes"]),
    annotations:{readOnlyHint:true,openWorldHint:true}}
]);
const CODE_RE=new RegExp(CODE);
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
export function validateFinanceHoldingsTool(name,args){
  if(!FINANCE_HOLDINGS_TOOLS.some(t=>t.name===name))return {ok:false,code:"HOLDINGS_UNKNOWN_TOOL"};
  if(!obj(args))return {ok:false,code:"HOLDINGS_INVALID_ARGS"};
  const keys=Object.keys(args);
  if(name==="finance_holdings")return keys.some(k=>k!=="market")||(args.market!==undefined&&!["all","TW","US","HK"].includes(args.market))?{ok:false,code:"HOLDINGS_INVALID_ARGS"}:{ok:true,args:args.market?{market:args.market}:{}};
  if(keys.some(k=>k!=="codes")||!Array.isArray(args.codes)||args.codes.length<1||args.codes.length>10||
     args.codes.some(c=>typeof c!=="string"||!CODE_RE.test(c)))return {ok:false,code:"HOLDINGS_INVALID_ARGS"};
  const codes=args.codes.map(canonicalSymbol);
  if(codes.includes(null))return {ok:false,code:"HOLDINGS_INVALID_ARGS"};
  if(new Set(codes).size!==codes.length)return {ok:false,code:"HOLDINGS_INVALID_ARGS"};
  return {ok:true,args:{codes}};
}
