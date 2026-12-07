-- Disposable database only. Adds U.S. checks to the existing P3 owner/auth/CAS suite.
\set ON_ERROR_STOP on
\ir p3-isolated-verify.sql
\ir ../../../supabase/migrations/20261208010000_lizhi_finance_us_holdings.sql
\ir ../../../supabase/migrations/20261208010000_lizhi_finance_us_holdings.sql

create temp table us_ledger_before as select count(*) n,md5(string_agg(to_jsonb(r)::text,'' order by user_id,kind,id)) digest from public.lizhi_finance_records r;
set role service_role;
do $$
declare
  a uuid:='11111111-1111-4111-8111-111111111111';
  b uuid:='22222222-2222-4222-8222-222222222222';
  rq uuid:='10000000-1000-4000-8000-100000000001';
  p jsonb:='{"code":"us:aapl","name":"Synthetic USA","shares":10,"avg_cost":120.50,"tax_category":"auto"}';
  result jsonb; again jsonb; h text;
begin
  result:=public.lizhi_finance_holding_write(a,rq,'create',null,null,p);
  h:=result->'holding'->>'id';
  if h is null or result->'holding'->>'code'<>'US:AAPL' or (result->'holding'->>'avg_cost')::numeric<>120.5 then
    raise exception 'US create did not preserve native cost';
  end if;
  again:=public.lizhi_finance_holding_write(a,rq,'create',null,null,p);
  if again->>'status'<>'already_applied' or again->'holding'<>result->'holding' then raise exception 'US idempotency regression'; end if;
  begin
    perform public.lizhi_finance_holding_write(a,gen_random_uuid(),'update',h,1,'{"code":"2330"}');
    raise exception 'US to TW market switch permitted';
  exception when check_violation then null; end;
  begin
    perform public.lizhi_finance_holding_write(a,gen_random_uuid(),'update',h,1,'{"tax_category":"etf"}');
    raise exception 'Taiwan tax accepted for a U.S. security';
  exception when check_violation then null; end;
  begin
    perform public.lizhi_finance_holding_write(b,gen_random_uuid(),'update',h,1,'{"shares":99}');
    raise exception 'Cross-owner update permitted';
  exception when no_data_found then null; end;
  result:=public.lizhi_finance_holding_write(a,gen_random_uuid(),'update',h,1,'{"shares":12}');
  if (result->'holding'->>'version')::int<>2 then raise exception 'V2 not persisted'; end if;
  begin
    perform public.lizhi_finance_holding_write(a,gen_random_uuid(),'delete',h,1,'{}');
    raise exception 'Stale delete permitted';
  exception when serialization_failure then null; end;
  result:=public.lizhi_finance_holding_write(a,gen_random_uuid(),'delete',h,2,'{}');
  if result->'holding'->>'deleted_at' is null then raise exception 'US soft delete not persisted'; end if;
end $$;
reset role;
set role authenticated;
set "request.jwt.claim.sub"='22222222-2222-4222-8222-222222222222';
set "test.allowed"='true';
do $$ begin
  if exists(select 1 from public.lizhi_finance_holdings where code='US:AAPL') then raise exception 'US RLS owner isolation failed'; end if;
  if has_function_privilege(current_user, 'public.lizhi_finance_holding_write(uuid,uuid,text,text,bigint,jsonb)', 'execute') then raise exception 'RPC privileges broadened'; end if;
end $$;
reset role;
do $$ begin
 if exists ((select count(*),md5(string_agg(to_jsonb(r)::text,'' order by user_id,kind,id)) from public.lizhi_finance_records r) except (select n,digest from us_ledger_before)) then raise exception 'Ledger changed';end if;
 if not exists(select 1 from public.lizhi_finance_holdings where id='legacy-1' and code='2330' and shares=1000) then raise exception 'Legacy holding changed';end if;
end $$;
select 'HOLDINGS_US_ISOLATED_VERIFY_PASS';
