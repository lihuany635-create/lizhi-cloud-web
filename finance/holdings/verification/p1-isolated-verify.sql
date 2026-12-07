-- Executed only by the isolated CI postgres:16 service. Never against production.
\set ON_ERROR_STOP on
\ir ../../budget/verification/p1-isolated-fixture.sql
\ir ../../../supabase/migrations/20261207120000_lizhi_finance_holdings.sql

-- A row written by the deployed v1 schema (before this candidate) must survive the upgrade.
insert into public.lizhi_finance_holdings(user_id,id,code,name,shares,avg_cost,created_at,updated_at)
values ('11111111-1111-4111-8111-111111111111','legacy-1','2330','台積電',1000,600,'2026-12-07T01:00:00Z','2026-12-07T01:00:00Z');

\ir ../sql/p1-holdings-versioning-candidate.sql
-- Applying twice must be a no-op (idempotent rollout / re-run).
\ir ../sql/p1-holdings-versioning-candidate.sql

do $$
declare r record;
begin
 select * into r from public.lizhi_finance_holdings where id='legacy-1';
 if r.version<>1 or r.tax_category<>'auto' or r.shares<>1000 then raise exception 'FAIL legacy row changed by upgrade: %',r; end if;
 raise notice 'PASS: existing row kept, defaults version=1 tax_category=auto';
end $$;

set role authenticated;
set "request.jwt.claim.sub"='11111111-1111-4111-8111-111111111111';
set "test.allowed"='true';

insert into public.lizhi_finance_holdings(user_id,id,code,name,shares,avg_cost,version)
values ('11111111-1111-4111-8111-111111111111','h1','0050','元大台灣50',2000,95,1);

do $$
declare r record;
begin
 select * into r from public.lizhi_finance_holdings where id='h1';
 if r.version<>1 or r.created_at is null or r.updated_at<>r.created_at then raise exception 'FAIL insert server timestamps/version: %',r; end if;
 raise notice 'PASS: insert starts at version 1 with server timestamps';
end $$;

do $$ begin
 begin
  insert into public.lizhi_finance_holdings(user_id,id,code,shares,avg_cost,version)
  values ('11111111-1111-4111-8111-111111111111','h2','2317',10,100,5);
  raise exception 'FAIL insert with version 5 accepted';
 exception when check_violation then raise notice 'PASS: insert must start at version 1'; end;
end $$;

-- Compare-and-set: device A edits version 1 → 2.
update public.lizhi_finance_holdings set shares=2500,version=2 where user_id='11111111-1111-4111-8111-111111111111' and id='h1' and version=1;
-- Device B still holds version 1: its CAS update matches nothing (no silent overwrite).
do $$
declare n integer; r record;
begin
 update public.lizhi_finance_holdings set shares=9999,version=2
   where user_id='11111111-1111-4111-8111-111111111111' and id='h1' and version=1;
 get diagnostics n=row_count;
 select * into r from public.lizhi_finance_holdings where id='h1';
 if n<>0 or r.shares<>2500 or r.version<>2 then raise exception 'FAIL stale CAS overwrote: n=% row=%',n,r; end if;
 raise notice 'PASS: stale device update matches 0 rows; newer edit preserved';
end $$;

do $$ begin
 begin
  update public.lizhi_finance_holdings set shares=1,version=7 where id='h1';
  raise exception 'FAIL version jump accepted';
 exception when check_violation then raise notice 'PASS: version must advance by exactly one'; end;
end $$;

do $$ begin
 begin
  update public.lizhi_finance_holdings set created_at='2000-01-01',version=3 where id='h1';
  raise exception 'FAIL created_at changed';
 exception when check_violation then raise notice 'PASS: identity/created_at immutable'; end;
end $$;

-- Soft delete is a versioned update; an old device cannot resurrect it with its stale version.
update public.lizhi_finance_holdings set deleted_at=now(),version=3 where id='h1' and version=2;
do $$
declare n integer; r record;
begin
 update public.lizhi_finance_holdings set deleted_at=null,version=3 where id='h1' and version=2;
 get diagnostics n=row_count;
 select * into r from public.lizhi_finance_holdings where id='h1';
 if n<>0 or r.deleted_at is null then raise exception 'FAIL stale device revived deleted row'; end if;
 raise notice 'PASS: deleted row cannot be revived by a stale version';
end $$;

do $$ begin
 begin
  delete from public.lizhi_finance_holdings where id='h1';
  raise exception 'FAIL hard delete allowed';
 exception when insufficient_privilege then raise notice 'PASS: hard delete denied'; end;
end $$;

do $$ begin
 begin
  update public.lizhi_finance_holdings set tax_category='bogus',version=4 where id='h1';
  raise exception 'FAIL invalid tax category accepted';
 exception when check_violation then raise notice 'PASS: tax category constrained'; end;
end $$;
update public.lizhi_finance_holdings set tax_category='exempt',version=4 where id='h1' and version=3;

-- Settings CAS.
insert into public.lizhi_finance_holdings_settings(user_id,fee_discount,min_fee,version)
values ('11111111-1111-4111-8111-111111111111',0.6,20,1);
do $$
declare n integer;
begin
 update public.lizhi_finance_holdings_settings set fee_discount=0.28,version=2 where user_id='11111111-1111-4111-8111-111111111111' and version=1;
 update public.lizhi_finance_holdings_settings set fee_discount=0.5,version=2 where user_id='11111111-1111-4111-8111-111111111111' and version=1;
 get diagnostics n=row_count;
 if n<>0 or (select fee_discount from public.lizhi_finance_holdings_settings)<>0.28 then raise exception 'FAIL settings stale overwrite'; end if;
 raise notice 'PASS: settings CAS rejects stale update';
end $$;
do $$ begin
 begin
  update public.lizhi_finance_holdings_settings set fee_discount=1.5,version=3;
  raise exception 'FAIL fee_discount > 1 accepted';
 exception when check_violation then raise notice 'PASS: fee_discount bounded'; end;
end $$;

-- Owner 2: sees nothing of owner 1, cannot write into owner 1.
set "request.jwt.claim.sub"='22222222-2222-4222-8222-222222222222';
do $$
declare n integer;
begin
 select count(*) into n from public.lizhi_finance_holdings;
 if n<>0 then raise exception 'FAIL owner 2 sees % holdings',n; end if;
 select count(*) into n from public.lizhi_finance_holdings_settings;
 if n<>0 then raise exception 'FAIL owner 2 sees settings'; end if;
 update public.lizhi_finance_holdings set shares=1,version=5 where id='h1';
 get diagnostics n=row_count;
 if n<>0 then raise exception 'FAIL owner 2 updated owner 1'; end if;
 begin
  insert into public.lizhi_finance_holdings(user_id,id,code,shares,avg_cost,version)
  values ('11111111-1111-4111-8111-111111111111','x','2330',1,1,1);
  raise exception 'FAIL owner 2 inserted as owner 1';
 exception when insufficient_privilege then null; end;
 raise notice 'PASS: cross-owner read/write isolated';
end $$;

-- Owner 1 but allowlist off (e.g. third-party OAuth client): nothing visible.
set "request.jwt.claim.sub"='11111111-1111-4111-8111-111111111111';
set "test.allowed"='false';
do $$
declare n integer;
begin
 select count(*) into n from public.lizhi_finance_holdings;
 if n<>0 then raise exception 'FAIL non-allowlisted session sees % rows',n; end if;
 raise notice 'PASS: restrictive allowlist applies';
end $$;

reset role;
set role anon;
do $$ begin
 begin
  perform 1 from public.lizhi_finance_holdings_settings;
  raise exception 'FAIL anon reads settings';
 exception when insufficient_privilege then raise notice 'PASS: anon denied'; end;
end $$;
reset role;
\echo HOLDINGS_P1_ISOLATED_VERIFY_PASS
