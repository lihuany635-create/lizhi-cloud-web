-- Add HKD-counter Hong Kong holdings. Do not move, insert, or modify user position/ledger rows.
begin;
do $$begin
 if to_regprocedure('public.lizhi_finance_holding_fraction_fee_guard()') is null
  or to_regprocedure('public.lizhi_finance_holding_write(uuid,uuid,text,text,bigint,jsonb)') is null
  or to_regclass('public.lizhi_finance_public_market_cache') is null then
  raise exception 'HOLDINGS_EXISTING_SCHEMA_REQUIRED';
 end if;
end$$;
alter table public.lizhi_finance_holdings drop constraint lizhi_finance_holdings_code_check,
 add constraint lizhi_finance_holdings_code_check check (code ~ '^([0-9]{4,6}[A-Z]?|HK:[0-9]{4}|US:[A-Z][A-Z0-9]{0,5}([.-][A-Z0-9]{1,2})?)$' and code <> 'HK:0000'),
 add constraint lizhi_finance_holdings_hk_guard check (code not like 'HK:%' or (tax_category = 'auto' and fee_schedule is null and shares=trunc(shares)));
alter table public.lizhi_finance_public_market_cache drop constraint lizhi_finance_public_market_cache_symbol_check,
 add constraint lizhi_finance_public_market_cache_symbol_check check (symbol in ('USD/TWD','HKD/TWD') or (symbol ~ '^(HK:[0-9]{4}|US:[A-Z][A-Z0-9]{0,5}([.-][A-Z0-9]{1,2})?)$' and symbol <> 'HK:0000'));
create or replace function public.lizhi_finance_holding_market_immutable()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if (case when new.code like 'US:%' then 'US' when new.code like 'HK:%' then 'HK' else 'TW' end)
    <> (case when old.code like 'US:%' then 'US' when old.code like 'HK:%' then 'HK' else 'TW' end) then
    raise exception 'HOLDINGS_MARKET_IMMUTABLE' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function public.lizhi_finance_holding_market_immutable() from public,anon,authenticated;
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
  if jsonb_typeof(p_fields->'code')<>'string' or (p_fields->>'code') !~ '^([0-9]{4,6}[A-Za-z]?|[Hh][Kk]:[0-9]{4}|[Uu][Ss]:[A-Za-z][A-Za-z0-9]{0,5}([.-][A-Za-z0-9]{1,2})?)$' then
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

create or replace function public.lizhi_finance_public_market_cache_put(p_symbol text,p_payload jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare k text; stamp timestamptz; old_stamp timestamptz;
begin
 if jsonb_typeof(p_payload)<>'object' or p_payload->>'source' is distinct from 'yahoo-finance' then raise exception 'MARKET_CACHE_INVALID'; end if;
 for k in select jsonb_object_keys(p_payload) loop
  if not(k=any(array['code','currency','market','exchange','instrument','price','prevClose','quotedAt','name','source','priceSource','sourceUrl','pair','rate','at','url','cachedAt'])) then raise exception 'MARKET_CACHE_INVALID'; end if;
 end loop;
 if p_symbol in ('USD/TWD','HKD/TWD') then
  if p_payload->>'pair' is distinct from p_symbol or jsonb_typeof(p_payload->'rate') is distinct from 'number' or not((p_payload->>'rate')::numeric between (case when p_symbol='USD/TWD' then 10 else 1 end) and (case when p_symbol='USD/TWD' then 100 else 30 end)) then raise exception 'MARKET_CACHE_INVALID'; end if;
  stamp:=(p_payload->>'at')::timestamptz;
 else
  if p_payload->>'code' is distinct from p_symbol or p_payload->>'currency' is distinct from (case when p_symbol like 'HK:%' then 'HKD' else 'USD' end) or jsonb_typeof(p_payload->'price') is distinct from 'number' or not((p_payload->>'price')::numeric>0 and (p_payload->>'price')::numeric<=1e8) then raise exception 'MARKET_CACHE_INVALID'; end if;
  stamp:=(p_payload->>'quotedAt')::timestamptz;
 end if;
 if stamp is null or stamp>now()+interval '5 minutes' or stamp<now()-interval '30 days' then raise exception 'MARKET_CACHE_INVALID'; end if;
 -- Lock symbol before comparing source timestamps: older out-of-order responses never replace newer ones.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finance-public-market:'||p_symbol,0));
 select coalesce(payload->>'quotedAt',payload->>'at')::timestamptz into old_stamp from public.lizhi_finance_public_market_cache where symbol=p_symbol;
 if old_stamp is null or stamp>=old_stamp then
  insert into public.lizhi_finance_public_market_cache(symbol,payload) values(p_symbol,p_payload)
  on conflict(symbol) do update set payload=excluded.payload,updated_at=now();
 end if;
end $$;
revoke all on function public.lizhi_finance_public_market_cache_put(text,jsonb) from public,anon,authenticated;
grant execute on function public.lizhi_finance_public_market_cache_put(text,jsonb) to service_role;
create or replace function public.lizhi_finance_public_market_cache_batch(p_rows jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare item record;
begin
 if jsonb_typeof(p_rows) is distinct from 'object' then raise exception 'MARKET_CACHE_INVALID'; end if;
 if (select count(*) from jsonb_object_keys(p_rows))>202 then raise exception 'MARKET_CACHE_INVALID'; end if;
 for item in select key,value from jsonb_each(p_rows) order by key loop
  perform public.lizhi_finance_public_market_cache_put(item.key,item.value);
 end loop;
end $$;
revoke all on function public.lizhi_finance_public_market_cache_batch(jsonb) from public,anon,authenticated;
grant execute on function public.lizhi_finance_public_market_cache_batch(jsonb) to service_role;
commit;
