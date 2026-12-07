-- Candidate only. Separates informational valuation from holdings and cash ledger.
begin;
create table if not exists public.lizhi_finance_us_valuations (
  user_id uuid not null,
  holding_id text not null,
  holding_version bigint not null check(holding_version>=1),
  code text not null check(code like 'US:%'),
  shares bigint not null check(shares between 1 and 1000000000),
  price_usd numeric(18,8) not null check(price_usd>0 and price_usd<=100000000),
  fx_spot_buy numeric(12,8) not null check(fx_spot_buy between 10 and 100),
  fx_spot_sell numeric(12,8) not null check(fx_spot_sell between 10 and 100 and fx_spot_sell>=fx_spot_buy and fx_spot_sell-fx_spot_buy<=1),
  usd_twd numeric(14,9) generated always as ((fx_spot_buy+fx_spot_sell)/2) stored,
  stock_as_of timestamptz not null,
  fx_as_of timestamptz not null,
  provider text not null check(provider='assistant-public-sources'),
  stock_url text not null check(length(stock_url)<=200 and stock_url ~ '^https://www[.](nasdaq[.]com/market-activity/(stocks|etfs)/[A-Za-z0-9.-]+(/historical/?|/real-time/?([?]time=[0-9]{1,3})?|/?)|nyse[.]com/quote/(XNYS|ARCX|XASE):[A-Za-z0-9.-]+/?)$'),
  fx_url text not null check(length(fx_url)<=200 and fx_url ~ '^https://rate[.]bot[.]com[.]tw/xrt(/all/day)?/?([?][Ll][Aa][Nn][Gg]=[A-Za-z-]+)?$'),
  saved_at timestamptz not null default clock_timestamp(),
  market_value_twd numeric(24,0) generated always as (round(shares*price_usd*(fx_spot_buy+fx_spot_sell)/2)) stored,
  primary key(user_id,holding_id),
  foreign key(user_id,holding_id) references public.lizhi_finance_holdings(user_id,id) on delete restrict
);
alter table public.lizhi_finance_us_valuations enable row level security;
drop policy if exists finance_valuation_read_own on public.lizhi_finance_us_valuations;
create policy finance_valuation_read_own on public.lizhi_finance_us_valuations for select to authenticated
 using (user_id=(select auth.uid()) and public.lizhi_web_is_allowed()
 and exists(select 1 from public.lizhi_finance_holdings h where h.user_id=lizhi_finance_us_valuations.user_id
   and h.id=lizhi_finance_us_valuations.holding_id and h.version=lizhi_finance_us_valuations.holding_version and h.deleted_at is null));
revoke all on public.lizhi_finance_us_valuations from public,anon,authenticated,service_role;
grant select on public.lizhi_finance_us_valuations to authenticated,service_role;

create or replace function public.lizhi_finance_save_us_valuation(
  p_owner uuid,p_holding_id text,p_expected_version bigint,p_code text,p_price numeric,p_fx_buy numeric,p_fx_sell numeric,
  p_stock_at timestamptz,p_fx_at timestamptz,p_stock_url text,p_fx_url text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare h public.lizhi_finance_holdings%rowtype;
declare v public.lizhi_finance_us_valuations%rowtype;
declare t timestamptz:=clock_timestamp();
begin
  if p_owner is null or p_holding_id is null or p_expected_version is null or p_code is null
    or p_price is null or not (p_price>0 and p_price<=100000000)
    or p_fx_buy is null or p_fx_sell is null or not (p_fx_buy between 10 and 100 and p_fx_sell between p_fx_buy and 100 and p_fx_sell-p_fx_buy<=1)
    or p_stock_url is null or p_fx_url is null
    or p_stock_at is null or p_stock_at not between t-interval '5 days' and t+interval '5 minutes'
    or p_fx_at is null or p_fx_at not between t-interval '3 days' and t+interval '5 minutes'
    then raise exception 'VALUATION_INVALID_MARKET_DATA' using errcode='23514'; end if;

  select * into h from public.lizhi_finance_holdings where user_id=p_owner and id=p_holding_id and deleted_at is null for share;
  if not found then raise exception 'VALUATION_HOLDING_NOT_FOUND' using errcode='P0002'; end if;
  if h.version<>p_expected_version or h.code<>p_code or h.code not like 'US:%' then
    raise exception 'VALUATION_HOLDING_CHANGED' using errcode='40001'; end if;

  if upper(regexp_replace(regexp_replace(regexp_replace(regexp_replace(p_stock_url,'[?].*$',''),'/?$',''),'/(historical|real-time)$',''),'^.*/',''))
       not in (split_part(p_code,':',2),'XNYS:'||split_part(p_code,':',2),'ARCX:'||split_part(p_code,':',2),'XASE:'||split_part(p_code,':',2))
    then raise exception 'VALUATION_INVALID_MARKET_DATA' using errcode='23514'; end if;

  insert into public.lizhi_finance_us_valuations as old(user_id,holding_id,holding_version,code,shares,price_usd,fx_spot_buy,fx_spot_sell,stock_as_of,fx_as_of,provider,stock_url,fx_url,saved_at)
  values(p_owner,h.id,h.version,h.code,h.shares,p_price,p_fx_buy,p_fx_sell,p_stock_at,p_fx_at,'assistant-public-sources',p_stock_url,p_fx_url,t)
  on conflict(user_id,holding_id) do update set holding_version=excluded.holding_version,code=excluded.code,
    shares=excluded.shares,price_usd=excluded.price_usd,fx_spot_buy=excluded.fx_spot_buy,fx_spot_sell=excluded.fx_spot_sell,
    stock_as_of=excluded.stock_as_of,fx_as_of=excluded.fx_as_of,stock_url=excluded.stock_url,fx_url=excluded.fx_url,saved_at=excluded.saved_at
  where old.holding_version<excluded.holding_version or
    (old.holding_version=excluded.holding_version and excluded.stock_as_of>=old.stock_as_of and excluded.fx_as_of>=old.fx_as_of
      and (excluded.stock_as_of>old.stock_as_of or excluded.fx_as_of>old.fx_as_of))
  returning * into v;

  if not found then
    select * into v from public.lizhi_finance_us_valuations where user_id=p_owner and holding_id=h.id;
    if v.holding_version<>h.version or v.stock_as_of<>p_stock_at or v.fx_as_of<>p_fx_at
      or v.price_usd<>round(p_price,8) or v.fx_spot_buy<>round(p_fx_buy,8) or v.fx_spot_sell<>round(p_fx_sell,8) or v.stock_url<>p_stock_url or v.fx_url<>p_fx_url then
      raise exception 'VALUATION_STALE_OR_CONFLICT' using errcode='40001';
    end if;
  end if;
  return to_jsonb(v)-'user_id';
end $$;

revoke all on function public.lizhi_finance_save_us_valuation(uuid,text,bigint,text,numeric,numeric,numeric,timestamptz,timestamptz,text,text) from public,anon,authenticated;
grant execute on function public.lizhi_finance_save_us_valuation(uuid,text,bigint,text,numeric,numeric,numeric,timestamptz,timestamptz,text,text) to service_role;
commit;
