-- P1 holdings v2 (owner-approved 2026-12-07). Same content as finance/holdings/sql/p1-holdings-versioning-candidate.sql.
-- Holdings v2: server-owned versions (compare-and-set), server timestamps, securities-tax class,
-- and one owner-scoped fee-settings row shared by the web page and the MCP.
-- Additive only: no row is deleted or rewritten except setting defaults on new columns.
-- Rollback (owner-approved only, after export): drop the two triggers/functions and the settings
-- table; the added holdings columns can stay (they have defaults and are ignored by v1 code).

-- ---------- holdings: versions + tax class ----------
alter table public.lizhi_finance_holdings
  add column if not exists version bigint not null default 1,
  add column if not exists tax_category text not null default 'auto';

do $$ begin
  if not exists (select 1 from pg_constraint where conname='lizhi_finance_holdings_version_check') then
    alter table public.lizhi_finance_holdings add constraint lizhi_finance_holdings_version_check check (version >= 1);
  end if;
  if not exists (select 1 from pg_constraint where conname='lizhi_finance_holdings_tax_category_check') then
    alter table public.lizhi_finance_holdings add constraint lizhi_finance_holdings_tax_category_check
      check (tax_category in ('auto','stock','etf','exempt'));
  end if;
end $$;

alter table public.lizhi_finance_holdings alter column created_at set default now();
alter table public.lizhi_finance_holdings alter column updated_at set default now();

-- The server, not device clocks, decides order: inserts start at version 1, every update must be
-- exactly version+1 of the stored row, identity columns are immutable, timestamps are server time.
create or replace function public.lizhi_finance_holdings_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if new.user_id <> old.user_id or new.id <> old.id or new.created_at <> old.created_at then
      raise exception 'HOLDINGS_IDENTITY_IMMUTABLE' using errcode='23514';
    end if;
    if new.version <> old.version+1 then
      raise exception 'HOLDINGS_VERSION_CONFLICT' using errcode='23514';
    end if;
    new.updated_at:=greatest(clock_timestamp(),old.updated_at);
  else
    if new.version <> 1 then
      raise exception 'HOLDINGS_INVALID_INITIAL_VERSION' using errcode='23514';
    end if;
    new.created_at:=clock_timestamp();
    new.updated_at:=new.created_at;
  end if;
  return new;
end $$;
revoke all on function public.lizhi_finance_holdings_guard() from public, anon, authenticated;

drop trigger if exists lizhi_finance_holdings_guard on public.lizhi_finance_holdings;
create trigger lizhi_finance_holdings_guard
  before insert or update on public.lizhi_finance_holdings
  for each row execute function public.lizhi_finance_holdings_guard();

-- ---------- fee settings shared by web and MCP ----------
create table if not exists public.lizhi_finance_holdings_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  fee_discount numeric(5,4) not null default 1 check (fee_discount > 0 and fee_discount <= 1),
  min_fee integer not null default 20 check (min_fee between 0 and 1000),
  version bigint not null default 1 check (version >= 1),
  updated_at timestamptz not null default now()
);

create or replace function public.lizhi_finance_holdings_settings_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if new.user_id <> old.user_id then raise exception 'HOLDINGS_IDENTITY_IMMUTABLE' using errcode='23514'; end if;
    if new.version <> old.version+1 then raise exception 'HOLDINGS_VERSION_CONFLICT' using errcode='23514'; end if;
  elsif new.version <> 1 then
    raise exception 'HOLDINGS_INVALID_INITIAL_VERSION' using errcode='23514';
  end if;
  new.updated_at:=clock_timestamp();
  return new;
end $$;
revoke all on function public.lizhi_finance_holdings_settings_guard() from public, anon, authenticated;

drop trigger if exists lizhi_finance_holdings_settings_guard on public.lizhi_finance_holdings_settings;
create trigger lizhi_finance_holdings_settings_guard
  before insert or update on public.lizhi_finance_holdings_settings
  for each row execute function public.lizhi_finance_holdings_settings_guard();

alter table public.lizhi_finance_holdings_settings enable row level security;
drop policy if exists "holdings_settings_select_own" on public.lizhi_finance_holdings_settings;
create policy "holdings_settings_select_own" on public.lizhi_finance_holdings_settings
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "holdings_settings_insert_own" on public.lizhi_finance_holdings_settings;
create policy "holdings_settings_insert_own" on public.lizhi_finance_holdings_settings
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "holdings_settings_update_own" on public.lizhi_finance_holdings_settings;
create policy "holdings_settings_update_own" on public.lizhi_finance_holdings_settings
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "holdings_settings_allowlist" on public.lizhi_finance_holdings_settings;
create policy "holdings_settings_allowlist" on public.lizhi_finance_holdings_settings
  as restrictive for all to authenticated
  using (public.lizhi_web_is_allowed()) with check (public.lizhi_web_is_allowed());

revoke all on table public.lizhi_finance_holdings_settings from anon;
grant select, insert, update on table public.lizhi_finance_holdings_settings to authenticated;
revoke delete, truncate, references, trigger on table public.lizhi_finance_holdings_settings from authenticated;
