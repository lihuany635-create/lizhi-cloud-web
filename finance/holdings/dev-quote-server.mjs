// Local development stand-in for the lizhi-finance-quotes Edge Function.
// Binds 127.0.0.1 only, no auth, same quote core. Use with http://127.0.0.1:4180/?open=finance&quotesDev=1
import http from "node:http";
import {normalizeCodes,fetchQuotes,QuoteError} from "../../supabase/functions/lizhi-finance-quotes/quote-core.mjs";

const port=Number(process.env.HOLDINGS_DEV_QUOTES_PORT||4182);
const allowed=new Set(["http://127.0.0.1:4180","http://localhost:4180"]);
http.createServer(async(req,res)=>{
  const origin=req.headers.origin||"";
  const headers={"content-type":"application/json; charset=utf-8","cache-control":"no-store",...(allowed.has(origin)?{"access-control-allow-origin":origin,"vary":"Origin"}:{})};
  if(origin&&!allowed.has(origin)){res.writeHead(403,headers);return res.end('{"ok":false,"error":{"code":"ORIGIN_NOT_ALLOWED"}}');}
  if(req.method==="OPTIONS"){res.writeHead(204,{...headers,"access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"content-type","access-control-allow-private-network":"true"});return res.end();}
  if(req.method!=="POST"||req.url!=="/quotes"){res.writeHead(404,headers);return res.end('{"ok":false,"error":{"code":"NOT_FOUND"}}');}
  try{
    let text="";for await(const chunk of req){text+=chunk;if(text.length>4096)throw new QuoteError(413,"BODY_TOO_LARGE");}
    const codes=normalizeCodes(JSON.parse(text||"{}").codes);
    const value=await fetchQuotes(codes);
    res.writeHead(200,headers);res.end(JSON.stringify({ok:true,...value}));
  }catch(error){
    res.writeHead(error instanceof QuoteError?error.status:400,headers);
    res.end(JSON.stringify({ok:false,error:{code:error.code||"INVALID_REQUEST"}}));
  }
}).listen(port,"127.0.0.1",()=>console.log(`Holdings dev quotes on http://127.0.0.1:${port}/quotes`));
