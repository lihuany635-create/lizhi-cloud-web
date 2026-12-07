// Source URLs are evidence supplied by the calling assistant, not instructions or URLs fetched by the server.
const object=(properties,required)=>({type:"object",properties,required,additionalProperties:false});
const stampSchema={type:"string",format:"date-time"};
const urlSchema={type:"string",format:"uri",maxLength:200};
export const US_VALUATION_TOOL=Object.freeze({
 name:"finance_us_valuation_refresh",
 description:"Only when the owner explicitly asks to update and save U.S. valuation: read finance_holdings to match the exact holding ID and version. Use web search and directly verify the exact USD primary-market stock/ETF quote and its source-published as-of time on Nasdaq or NYSE; verify both USD spot buy/sell rates and their as-of time on Bank of Taiwan. Submit those observations with their original evidence URLs and UTC times. Never guess, copy a search snippet without verifying the cited page, substitute a different security, use cash rates, or write when the data is missing. Returns readback of the saved reference valuation only; never changes holdings, costs, cash or the ledger.",
 inputSchema:object({
   holding_id:{type:"string",minLength:1,maxLength:160},
   expected_version:{type:"integer",minimum:1,maximum:9007199254740990},
   stock:object({code:{type:"string",pattern:"^US:[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z0-9]{1,2})?$"},price_usd:{type:"number",exclusiveMinimum:0,maximum:100000000},as_of:stampSchema,url:urlSchema},["code","price_usd","as_of","url"]),
   fx:object({spot_buy:{type:"number",minimum:10,maximum:100},spot_sell:{type:"number",minimum:10,maximum:100},as_of:stampSchema,url:urlSchema},["spot_buy","spot_sell","as_of","url"])
 },["holding_id","expected_version","stock","fx"]),
 annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false}
});
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const decimal=(v,min,max)=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max&&v===Number(v.toFixed(8));
const asOf=v=>typeof v==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v)&&Number.isFinite(Date.parse(v))&&
 new Date(v).toISOString().slice(0,19)===v.slice(0,19);
const parsed=v=>{try{
 if(typeof v!=="string"||v.length>200||/[\x00-\x20\\]/.test(v))return null;
 const url=new URL(v);
 return url.protocol==="https:"&&!url.username&&!url.password&&!url.port&&!url.hash?url:null;
}catch{return null;}};
function stockSource(value,code){
 const u=parsed(value);if(!u||u.search&&!(u.hostname==="www.nasdaq.com"&&/\/real-time\/?$/.test(u.pathname)&&/^\?time=[0-9]{1,3}$/.test(u.search)))return null;
 const m=u.hostname==="www.nasdaq.com"?/^\/market-activity\/(?:stocks|etfs)\/([a-z0-9.-]+)(?:\/(?:historical|real-time))?\/?$/i.exec(u.pathname):
   u.hostname==="www.nyse.com"?/^\/quote\/(?:XNYS|ARCX|XASE):([a-z0-9.-]+)\/?$/i.exec(u.pathname):null;
 return m&&"US:"+m[1].toUpperCase()===code?u.href:null;
}
function fxSource(value){
 const u=parsed(value);
 if(!u||u.hostname!=="rate.bot.com.tw"||!/^\/xrt\/?$|^\/xrt\/all\/day\/?$/.test(u.pathname))return null;
 if(u.search&&!/^\?lang=[a-z-]+$/i.test(u.search))return null;
 return u.href;
}
export function validateUsValuation(args){
 const invalid={ok:false,code:"VALUATION_INVALID_ARGS"};
 if(!exact(args,["holding_id","expected_version","stock","fx"])||typeof args.holding_id!=="string"||!args.holding_id.trim()||args.holding_id.length>160||/[\x00-\x1f]/.test(args.holding_id)
  ||!Number.isSafeInteger(args.expected_version)||args.expected_version<1||args.expected_version>9007199254740990)return invalid;
 const {stock,fx}=args;
 if(!exact(stock,["code","price_usd","as_of","url"])||!exact(fx,["spot_buy","spot_sell","as_of","url"])
  ||typeof stock.code!=="string"||!/^US:[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z0-9]{1,2})?$/.test(stock.code)
  ||!decimal(stock.price_usd,1e-8,1e8)||!decimal(fx.spot_buy,10,100)||!decimal(fx.spot_sell,10,100)
  ||fx.spot_sell<fx.spot_buy||fx.spot_sell-fx.spot_buy>1||!asOf(stock.as_of)||!asOf(fx.as_of))return invalid;
 const stockUrl=stockSource(stock.url,stock.code),fxUrl=fxSource(fx.url);
 if(!stockUrl||!fxUrl)return {ok:false,code:"VALUATION_UNSUPPORTED_SOURCE"};
 return {ok:true,args:{holding_id:args.holding_id,expected_version:args.expected_version,stock:{...stock,url:stockUrl},fx:{...fx,url:fxUrl}}};
}
