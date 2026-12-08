-- CANDIDATE ONLY. Fractional US holdings + per-position broker fees; no production writes authorized yet.
-- No data migration or record writes. Code namespace stores market without altering row schema.
begin;
alter table public.lizhi_finance_holdings alter column shares type numeric using shares::numeric;
alter table public.lizhi_finance_holdings add column if not exists fee_schedule jsonb;
create or replace function public.lizhi_finance_holding_fraction_fee_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
declare k text; n numeric; f jsonb:=new.fee_schedule;
begin
 if new.shares<=0 or new.shares>1000000000 or new.shares<>round(new.shares,6) or new.code not like 'US:%' and new.shares<>trunc(new.shares) then raise exception 'HOLDINGS_INVALID_ARGS'; end if;
 if f is not null then
  if new.code not like 'US:%' or jsonb_typeof(f)<>'object' or not(f ?& array['broker','rate','perShare','minimum','flat','regulatoryRate']) or (select count(*) from jsonb_object_keys(f))<>6 or jsonb_typeof(f->'broker')<>'string' or length(btrim(f->>'broker')) not between 1 and 60 or (f->>'broker') ~ '[[:cntrl:]]' then raise exception 'HOLDINGS_INVALID_ARGS'; end if;
  foreach k in array array['rate','perShare','minimum','flat','regulatoryRate'] loop
   if jsonb_typeof(f->k)<>'number' then raise exception 'HOLDINGS_INVALID_ARGS'; end if;
   n:=(f->>k)::numeric;
   if n<0 or n<>round(n,8) or n>(case when k in ('rate','regulatoryRate') then 0.1 else 1000 end) then raise exception 'HOLDINGS_INVALID_ARGS'; end if;
  end loop;
 end if;
 return new;
end $$;
revoke all on function public.lizhi_finance_holding_fraction_fee_guard() from public,anon,authenticated;
drop trigger if exists lizhi_finance_holding_fraction_fee_guard on public.lizhi_finance_holdings;
create trigger lizhi_finance_holding_fraction_fee_guard before insert or update on public.lizhi_finance_holdings for each row execute function public.lizhi_finance_holding_fraction_fee_guard();
do $$ begin
  if to_regprocedure('public.lizhi_finance_holding_write(uuid,uuid,text,text,bigint,jsonb)') is null then
    raise exception 'HOLDINGS_P3_REQUIRED';
  end if;
end $$;
alter table public.lizhi_finance_holdings drop constraint if exists lizhi_finance_holdings_code_check;
alter table public.lizhi_finance_holdings add constraint lizhi_finance_holdings_code_check
  check (code ~ '^([0-9]{4,6}[A-Z]?|US:[A-Z][A-Z0-9]{0,5}([.-][A-Z0-9]{1,2})?)$');
alter table public.lizhi_finance_holdings drop constraint if exists lizhi_finance_holdings_us_tax_check;
alter table public.lizhi_finance_holdings add constraint lizhi_finance_holdings_us_tax_check
  check (code not like 'US:%' or tax_category='auto');
create or replace function public.lizhi_finance_holding_market_immutable()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if (new.code like 'US:%') <> (old.code like 'US:%') then
    raise exception 'HOLDINGS_MARKET_IMMUTABLE' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function public.lizhi_finance_holding_market_immutable() from public,anon,authenticated;
drop trigger if exists lizhi_finance_holding_market_immutable on public.lizhi_finance_holdings;
create trigger lizhi_finance_holding_market_immutable before update of code on public.lizhi_finance_holdings
  for each row execute function public.lizhi_finance_holding_market_immutable();
create or replace function public.lizhi_finance_holding_write(
 p_owner uuid,p_request_id uuid,p_action text,p_holding_id text,p_expected_version bigint,p_fields jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare prior public.lizhi_finance_holding_requests%rowtype;
declare row_data public.lizhi_finance_holdings%rowtype;
declare wanted jsonb;
declare receipt jsonb;
declare field_name text;
declare n numeric;
declare row_id text;
begin
 if p_owner is null or p_request_id is null or p_action is null or p_action not in ('create','update','delete')
  or p_fields is null or jsonb_typeof(p_fields)<>'object' then
  raise exception 'HOLDINGS_INVALID_ARGS' using errcode='22023';
 end if;
 if p_action='create' then
  if p_holding_id is not null or p_expected_version is not null or
   not (p_fields ?& array['code','shares','avg_cost','tax_category']) then
   raise exception 'HOLDINGS_INVALID_ARGS' using errcode='22023';
  end if;
 else
  if p_holding_id is null or char_length(p_holding_id) not between 1 and 160 or
   p_expected_version is null or p_expected_version not between 1 and 9007199254740990 then
   raise exception 'HOLDINGS_INVALID_ARGS' using errcode='22023';
  end if;
  if (p_action='delete' and p_fields<>'{}'::jsonb) or (p_action='update' and p_fields='{}'::jsonb) then
   raise exception 'HOLDINGS_INVALID_ARGS' using errcode='22023';
  end if;
 end if;
 -- Independent SQL allowlist; no notes, owner, version, timestamps or arbitrary fields.
 for field_name in select jsonb_object_keys(p_fields) loop
  if field_name not in ('code','name','shares','avg_cost','tax_category','fee_schedule') then
   raise exception 'HOLDINGS_INVALID_ARGS' using errcode='22023';
  end if;
 end loop;
 if p_fields ? 'code' then
  if jsonb_typeof(p_fields->'code')<>'string' or (p_fields->>'code') !~ '^([0-9]{4,6}[A-Za-z]?|[Uu][Ss]:[A-Za-z][A-Za-z0-9]{0,5}([.-][A-Za-z0-9]{1,2})?)$' then
   raise exception 'HOLDINGS_INVALID_ARGS' using errcode='22023';
  end if;
  p_fields:=jsonb_set(p_fields,'{code}',to_jsonb(upper(p_fields->>'code')));
 end if;
 if p_fields ? 'name' then
  if jsonb_typeof(p_fields->'name')<>'string' or char_length(p_fields->>'name')>40 or (p_fields->>'name') ~ '[[:cntrl:]]' then
   raise exception 'HOLDINGS_INVALID_ARGS' using errcode='22023';
  end if;
 elsif p_action='create' then p_fields:=p_fields || '{"name":""}'::jsonb;
 end if;
 if p_fields ? 'shares' then
  if jsonb_typeof(p_fields->'shares')<>'number' then raise exception 'HOLDINGS_INVALID_ARGS' using errcode='22023'; end if;
  n:=(p_fields->>'shares')::numeric;
  if n<=0 or n>1000000000 or n<>round(n,6) then raise exception 'HOLDINGS_INVALID_ARGS' using errcode='22023'; end if;
 end if;
 if p_fields ? 'avg_cost' then
  if jsonb_typeof(p_fields->'avg_cost')<>'number' then raise exception 'HOLDINGS_INVALID_ARGS' using errcode='22023'; end if;
  n:=(p_fields->>'avg_cost')::numeric;
  if n<=0 or n>1000000 or n<>round(n,4) then raise exception 'HOLDINGS_INVALID_ARGS' using errcode='22023'; end if;
 end if;
 if p_fields ? 'tax_category' and (jsonb_typeof(p_fields->'tax_category')<>'string' or
  (p_fields->>'tax_category') not in ('auto','stock','etf','exempt')) then
  raise exception 'HOLDINGS_INVALID_ARGS' using errcode='22023';
 end if;
 wanted:=jsonb_build_object('action',p_action,'holding_id',p_holding_id,'expected_version',p_expected_version,'fields',p_fields);
 -- Serialize the same request across workers/processes, not an in-memory dedup cache.
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text || ':' || p_request_id::text,0));
 select * into prior from public.lizhi_finance_holding_requests where user_id=p_owner and request_id=p_request_id;
 if found then
  if prior.intent<>wanted then raise exception 'HOLDINGS_REQUEST_CONFLICT' using errcode='23505'; end if;
  return prior.receipt || '{"status":"already_applied"}'::jsonb;
 end if;
 if p_action='create' then
  row_id:=gen_random_uuid()::text;
  insert into public.lizhi_finance_holdings(user_id,id,code,name,shares,avg_cost,tax_category,fee_schedule,version)
  values(p_owner,row_id,p_fields->>'code',p_fields->>'name',(p_fields->>'shares')::numeric,
   (p_fields->>'avg_cost')::numeric,p_fields->>'tax_category',nullif(p_fields->'fee_schedule','null'::jsonb),1) returning * into row_data;
 else
  select * into row_data from public.lizhi_finance_holdings where user_id=p_owner and id=p_holding_id for update;
  if not found then raise exception 'HOLDINGS_NOT_FOUND' using errcode='P0002'; end if;
  if row_data.deleted_at is not null then raise exception 'HOLDINGS_DELETED' using errcode='23514'; end if;
  if row_data.version<>p_expected_version then raise exception 'HOLDINGS_VERSION_CONFLICT' using errcode='40001'; end if;
  update public.lizhi_finance_holdings set
   code=coalesce(p_fields->>'code',code),name=coalesce(p_fields->>'name',name),
   shares=coalesce((p_fields->>'shares')::numeric,shares),avg_cost=coalesce((p_fields->>'avg_cost')::numeric,avg_cost),
   tax_category=coalesce(p_fields->>'tax_category',tax_category),fee_schedule=case when p_fields ? 'fee_schedule' then nullif(p_fields->'fee_schedule','null'::jsonb) else fee_schedule end,version=p_expected_version+1,
   deleted_at=case when p_action='delete' then clock_timestamp() else null end
   where user_id=p_owner and id=p_holding_id and version=p_expected_version returning * into row_data;
  if not found then raise exception 'HOLDINGS_VERSION_CONFLICT' using errcode='40001'; end if;
 end if;
 -- Readback in the same atomic transaction, excluding owner and private fields.
 receipt:=jsonb_build_object('status','applied','request_id',p_request_id,'action',p_action,
  'holding',jsonb_build_object('id',row_data.id,'code',row_data.code,'name',row_data.name,'shares',row_data.shares,
   'avg_cost',row_data.avg_cost,'tax_category',row_data.tax_category,'fee_schedule',row_data.fee_schedule,'version',row_data.version,
   'created_at',row_data.created_at,'updated_at',row_data.updated_at,'deleted_at',row_data.deleted_at));
 insert into public.lizhi_finance_holding_requests(user_id,request_id,intent,receipt)
 values(p_owner,p_request_id,wanted,receipt);
 return receipt;
end $$;
revoke all on function public.lizhi_finance_holding_write(uuid,uuid,text,text,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.lizhi_finance_holding_write(uuid,uuid,text,text,bigint,jsonb) to service_role;

commit;
