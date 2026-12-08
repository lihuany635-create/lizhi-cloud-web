-- CANDIDATE ONLY. Public market cache, not a ledger. Deploy only after approval.
begin;
create table if not exists public.lizhi_finance_public_market_cache(
 symbol text primary key check(symbol='USD/TWD' or symbol ~ '^US:[A-Z][A-Z0-9]{0,5}([.-][A-Z0-9]{1,2})?$'),
 payload jsonb not null check(jsonb_typeof(payload)='object'), updated_at timestamptz not null default now()
);
alter table public.lizhi_finance_public_market_cache enable row level security;
revoke all on public.lizhi_finance_public_market_cache from public,anon,authenticated;
grant select on public.lizhi_finance_public_market_cache to service_role;
create or replace function public.lizhi_finance_public_market_cache_put(p_symbol text,p_payload jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare k text; stamp timestamptz; old_stamp timestamptz;
begin
 if jsonb_typeof(p_payload)<>'object' or p_payload->>'source' is distinct from 'yahoo-finance' then raise exception 'MARKET_CACHE_INVALID'; end if;
 for k in select jsonb_object_keys(p_payload) loop
  if not(k=any(array['code','currency','market','exchange','instrument','price','prevClose','quotedAt','name','source','priceSource','sourceUrl','pair','rate','at','url','cachedAt'])) then raise exception 'MARKET_CACHE_INVALID'; end if;
 end loop;
 if p_symbol='USD/TWD' then
  if p_payload->>'pair' is distinct from 'USD/TWD' or jsonb_typeof(p_payload->'rate') is distinct from 'number' or not((p_payload->>'rate')::numeric between 10 and 100) then raise exception 'MARKET_CACHE_INVALID'; end if;
  stamp:=(p_payload->>'at')::timestamptz;
 else
  if p_payload->>'code' is distinct from p_symbol or p_payload->>'currency' is distinct from 'USD' or jsonb_typeof(p_payload->'price') is distinct from 'number' or not((p_payload->>'price')::numeric>0 and (p_payload->>'price')::numeric<=1e8) then raise exception 'MARKET_CACHE_INVALID'; end if;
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
 if (select count(*) from jsonb_object_keys(p_rows))>201 then raise exception 'MARKET_CACHE_INVALID'; end if;
 for item in select key,value from jsonb_each(p_rows) order by key loop
  perform public.lizhi_finance_public_market_cache_put(item.key,item.value);
 end loop;
end $$;
revoke all on function public.lizhi_finance_public_market_cache_batch(jsonb) from public,anon,authenticated;
grant execute on function public.lizhi_finance_public_market_cache_batch(jsonb) to service_role;
commit;
