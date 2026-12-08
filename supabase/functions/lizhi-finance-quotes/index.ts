import {configureAutomaticQuotes} from '../lizhi-finance-quotes/overseas-quotes.mjs';
import {publicMarketCache} from '../lizhi-finance-quotes/public-market-cache.mjs';
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "npm:@supabase/supabase-js@2.109.0";
import {defaultMarketQuotes,normalizeMarketCodes} from "./overseas-quotes.mjs";
import {handleQuoteRequest} from "./quote-core.mjs";

/**
 * Read-only Taiwan stock quotes for the owner's Finance holdings page.
 * Access = verified user JWT AND public.lizhi_web_is_allowed() evaluated with that JWT
 * (same single-owner allowlist as the finance tables). Optional LIZHI_FINANCE_QUOTES_OWNER_UID pins one UID.
 * The caller's Supabase user JWT is verified with Auth (getUser); no table
 * is read or written and no trading capability exists. The service-role
 * key is only used server-side for token verification and never returned.
 */
const url=Deno.env.get("SUPABASE_URL")||"";
const serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const ownerUid=Deno.env.get("LIZHI_FINANCE_QUOTES_OWNER_UID")||"";
const anonKey=Deno.env.get("SUPABASE_ANON_KEY")||"";
const auth=url&&serviceKey?createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}}):null;
const cache=new Map();

async function verifyUser(token:string){
  if(!auth)throw new Error("AUTH_UNAVAILABLE");
  const {data,error}=await auth.auth.getUser(token);
  if(error||!data?.user?.id)throw new Error("AUTH_INVALID");
  // Evaluate the DB allowlist as the caller (their JWT), so RLS semantics stay the single source of truth.
  const rpc=await fetch(`${url}/rest/v1/rpc/lizhi_web_is_allowed`,{method:"POST",headers:{apikey:anonKey||serviceKey,authorization:`Bearer ${token}`,"content-type":"application/json"},body:"{}"});
  const allowed=rpc.ok?(await rpc.json())===true:false;
  return {id:data.user.id,allowed};
}

configureAutomaticQuotes({enabled:Deno.env.get("LIZHI_FINANCE_US_AUTOMATIC_ENABLED")!=="false",cacheAdapter:publicMarketCache(auth)});
Deno.serve(request=>handleQuoteRequest(request,{ownerUid,verifyUser,cache,normalize:normalizeMarketCodes,fetchMarketQuotes:defaultMarketQuotes}));
