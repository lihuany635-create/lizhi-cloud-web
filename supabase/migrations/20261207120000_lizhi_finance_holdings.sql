-- 持股雲端表：讓 ChatGPT 理財 MCP 能讀取本人持股（唯讀），網頁以本人身分同步。
-- 只存代號、名稱、股數、平均成本；備註留在瀏覽器本機，不上雲。
-- RLS：本人 own policies + RESTRICTIVE 單一使用者白名單（與 lizhi_finance_records 一致）。
-- MCP 以 service role 讀取，且每次查詢都以驗證過的 uid 過濾；MCP 不提供任何寫入。
-- 回退：drop table public.lizhi_finance_holdings;



create table if not exists public.lizhi_finance_holdings (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (char_length(id) between 1 and 160),
  code text not null check (code ~ '^[0-9]{4,6}[A-Z]?$'),
  name text not null default '' check (char_length(name) <= 40),
  shares bigint not null check (shares > 0 and shares <= 1000000000),
  avg_cost numeric(14,4) not null check (avg_cost > 0 and avg_cost <= 1000000),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  primary key (user_id, id),
  check (updated_at >= created_at)
);

create index if not exists lizhi_finance_holdings_user_updated_idx
  on public.lizhi_finance_holdings (user_id, updated_at desc);

alter table public.lizhi_finance_holdings enable row level security;

drop policy if exists "holdings_select_own" on public.lizhi_finance_holdings;
create policy "holdings_select_own" on public.lizhi_finance_holdings
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "holdings_insert_own" on public.lizhi_finance_holdings;
create policy "holdings_insert_own" on public.lizhi_finance_holdings
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists "holdings_update_own" on public.lizhi_finance_holdings;
create policy "holdings_update_own" on public.lizhi_finance_holdings
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- No delete policy: the browser soft-deletes (deleted_at) so other devices learn about removals.

drop policy if exists "holdings_allowlist" on public.lizhi_finance_holdings;
create policy "holdings_allowlist" on public.lizhi_finance_holdings
  as restrictive for all to authenticated
  using (public.lizhi_web_is_allowed())
  with check (public.lizhi_web_is_allowed());

revoke all on table public.lizhi_finance_holdings from anon;
grant select, insert, update on table public.lizhi_finance_holdings to authenticated;
revoke delete, truncate, references, trigger on table public.lizhi_finance_holdings from authenticated;


