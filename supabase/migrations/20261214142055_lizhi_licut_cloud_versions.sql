-- Cloud edits are immutable snapshots. The device project and queue are unchanged.
create table if not exists public.lizhi_licut_cloud_versions (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  parent_id uuid,
  source_rev bigint not null check (source_rev >= 0),
  label text not null check (char_length(label) between 1 and 100),
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  project jsonb not null check (jsonb_typeof(project) = 'object' and octet_length(project::text) <= 1048576),
  receipts jsonb not null check (jsonb_typeof(receipts) = 'array' and jsonb_array_length(receipts) between 1 and 30),
  created_at timestamptz not null default now(),
  primary key (user_id,id),
  foreign key (user_id,parent_id) references public.lizhi_licut_cloud_versions(user_id,id)
);
alter table public.lizhi_licut_cloud_versions enable row level security;
revoke all on public.lizhi_licut_cloud_versions from public, anon, authenticated, service_role;
grant select,insert on public.lizhi_licut_cloud_versions to service_role;
create index if not exists lizhi_licut_cloud_recent_idx
on public.lizhi_licut_cloud_versions (user_id,created_at desc,id desc);
