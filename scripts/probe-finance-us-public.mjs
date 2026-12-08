// Fixed public symbols only. No credentials, portfolios or owner context. Not a production acceptance test.
import {createAutomaticMarketQuotes} from '../supabase/functions/lizhi-finance-quotes/automatic-us-quotes.mjs';
const transport=[];
const result=await createAutomaticMarketQuotes({fetchImpl:async(u,o)=>{const symbol=decodeURIComponent(u.pathname.split('/').pop());try{const r=await fetch(u,o);transport.push({symbol,httpStatus:r.status});return r}catch(e){transport.push({symbol,error:e?.name==='AbortError'?'timeout':'network'});throw Error('PUBLIC_SOURCE_UNAVAILABLE')}}})(['AAPL','VOO','NVDA']);
const symbols=['US:AAPL','US:VOO','US:NVDA'].map(code=>({code,stock:!!result.quotes[code],fx:!!result.quotes[code]?.fx,quotedAt:result.quotes[code]?.quotedAt??null,fxAt:result.quotes[code]?.fx?.at??null}));
const pass=symbols.every(r=>r.stock&&r.fx);console.log(JSON.stringify({scope:'fixed_public_symbols_not_production',checkedAt:new Date().toISOString(),status:pass?'PASS':'FAILED_OR_UNAVAILABLE',transport,symbols},null,2));if(!pass)process.exitCode=1;
