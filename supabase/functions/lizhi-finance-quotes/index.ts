import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {handleQuoteRequest} from "./quote-core.mjs";

/**
 * Read-only Taiwan stock quotes for the owner's Finance holdings page.
 * FAIL CLOSED until LIZHI_FINANCE_QUOTES_OWNER_UID is configured.
 * The caller's Supabase user JWT is verified against Auth /user; no ledger
 * data is read, nothing is written, and no trading capability exists.
 */
const url=Deno.env.get("SUPABASE_URL")||"";
const anonKey=Deno.env.get("SUPABASE_ANON_KEY")||"";
const ownerUid=Deno.env.get("LIZHI_FINANCE_QUOTES_OWNER_UID")||"";
const cache=new Map();

async function verifyUser(token:string){
  const response=await fetch(`${url}/auth/v1/user`,{headers:{apikey:anonKey,authorization:`Bearer ${token}`}});
  if(!response.ok)throw new Error("AUTH_INVALID");
  const user=await response.json();
  return {id:String(user?.id||"")};
}

Deno.serve(request=>handleQuoteRequest(request,{ownerUid,verifyUser,cache}));
