-- Disposable PostgreSQL 16 ONLY. Never run fixture scripts against Supabase.
\set ON_ERROR_STOP on
\ir us-isolated-verify.sql
\ir ../sql/us-fractional-portfolio-candidate.sql
\ir ../sql/us-public-market-cache-candidate.sql
set role service_role;
do $$
declare r jsonb; h text; a uuid:='11111111-1111-4111-8111-111111111111'; rq uuid:=gen_random_uuid(); p jsonb:='{"code":"US:VOO","shares":0.125001,"avg_cost":120.1234,"tax_category":"auto","fee_schedule":{"broker":"Synthetic","rate":0.001,"perShare":0.005,"minimum":1,"flat":0.1,"regulatoryRate":0.00002}}';
begin
 r:=public.lizhi_finance_holding_write(a,rq,'create',null,null,p);h:=r->'holding'->>'id';
 if (r->'holding'->>'shares')::numeric<>0.125001 or (r->'holding'->>'version')::int<>1 then raise exception 'Fraction lost';end if;
 if public.lizhi_finance_holding_write(a,rq,'create',null,null,p)->>'status'<>'already_applied' then raise exception 'Replay duplicated';end if;
 begin
  perform public.lizhi_finance_holding_write(a,gen_random_uuid(),'update',h,1,'{"shares":0.1234567}');raise exception '7dp accepted';
 exception when others then if sqlerrm not like '%HOLDINGS_INVALID_ARGS%' then raise;end if;end;
 r:=public.lizhi_finance_holding_write(a,gen_random_uuid(),'update',h,1,'{"shares":0.5,"fee_schedule":null}');
 if (r->'holding'->>'version')::int<>2 then raise exception 'CAS failed';end if;
 begin perform public.lizhi_finance_holding_write(a,gen_random_uuid(),'delete',h,1,'{}');raise exception 'stale CAS accepted';exception when serialization_failure then null;end;
 r:=public.lizhi_finance_holding_write(a,gen_random_uuid(),'delete',h,2,'{}');
 if r->'holding'->>'deleted_at' is null then raise exception 'Hard delete';end if;
end $$;
reset role;
do $$ begin
 if has_table_privilege('authenticated','public.lizhi_finance_public_market_cache','select') or has_function_privilege('anon','public.lizhi_finance_public_market_cache_batch(jsonb)','execute') then raise exception 'Cache public access';end if;
 if exists ((select count(*),md5(string_agg(to_jsonb(r)::text,'' order by user_id,kind,id)) from public.lizhi_finance_records r) except (select n,digest from us_ledger_before)) then raise exception 'Ledger changed';end if;
end $$;
select 'HOLDINGS_US_PORTFOLIO_VERIFY_PASS';
