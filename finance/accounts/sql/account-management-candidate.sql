-- CANDIDATE ONLY. Original ledger. No production execution without approval.
begin;
create table if not exists public.lizhi_finance_account_requests (
 user_id uuid not null references auth.users(id), request_id uuid not null,
 intent jsonb not null, receipt jsonb not null, created_at timestamptz not null default clock_timestamp(),
 primary key(user_id,request_id)
);
alter table public.lizhi_finance_account_requests enable row level security;
revoke all on public.lizhi_finance_account_requests from public,anon,authenticated,service_role;
grant select on public.lizhi_finance_account_requests to service_role;

-- Same owner lock is used by account mutations and all ledger reference changes.
-- Direct account writes are retired: compatible browser wrapper below provides CAS.
create or replace function public.lizhi_finance_account_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
declare r record; a text; who uuid;
begin
 if tg_op='DELETE' then
   if old.kind='accounts' then raise exception 'ACCOUNTS_HARD_DELETE_FORBIDDEN' using errcode='42501'; end if;
   return old;
 end if;
 if tg_op='UPDATE' and (new.user_id<>old.user_id or new.kind<>old.kind or new.id<>old.id) then
   raise exception 'ACCOUNTS_IMMUTABLE_SCOPE' using errcode='23514';
 end if;
 if new.kind in ('accounts','transactions','creditCards') then
   perform pg_advisory_xact_lock(hashtextextended('finance-account-owner:'||new.user_id::text,0));
 end if;
 if new.kind='accounts' then
   if current_user in ('anon','authenticated','service_role') then
     raise exception 'ACCOUNTS_USE_VERSIONED_RPC' using errcode='42501';
   end if;
   return new;
 end if;
 -- Preserve history: only NEW references (or resurrected transactions) must be usable.
 if new.kind='transactions' and new.deleted_at is null and coalesce(new.payload->>'deletedAt','')='' then
   foreach a in array array[new.payload->>'accountId',new.payload->>'fromAccountId',new.payload->>'toAccountId'] loop
    if a is null or a='' then continue; end if;
    if tg_op='UPDATE' and old.deleted_at is null and coalesce(old.payload->>'deletedAt','')='' and
       a in (old.payload->>'accountId',old.payload->>'fromAccountId',old.payload->>'toAccountId') then continue; end if;
    select * into r from public.lizhi_finance_records where user_id=new.user_id and kind='accounts' and id=a;
    if not found or r.deleted_at is not null or coalesce(r.payload->>'deletedAt','')<>'' or coalesce(r.payload->>'archived','false')='true' then
      raise exception 'ACCOUNTS_INACTIVE_REFERENCE' using errcode='23514';
    end if;
   end loop;
 end if;
 if new.kind='creditCards' and new.deleted_at is null and coalesce(new.payload->>'archived','false')<>'true' then
   a:=new.payload->>'linkedPaymentAccountId';
   if a is not null and a<>'' then
    if tg_op='INSERT' or old.payload->>'linkedPaymentAccountId' is distinct from a or old.deleted_at is not null or coalesce(old.payload->>'deletedAt','')<>'' or old.payload->>'archived'='true' then
     if not exists(select 1 from public.lizhi_finance_records where user_id=new.user_id and kind='accounts' and id=a and deleted_at is null and coalesce(payload->>'deletedAt','')='' and coalesce(payload->>'archived','false')<>'true') then
      raise exception 'ACCOUNTS_INACTIVE_REFERENCE' using errcode='23514'; end if;
    end if;
   end if;
 end if;
 return new;
end $$;
revoke all on function public.lizhi_finance_account_guard() from public,anon,authenticated;
drop trigger if exists lizhi_finance_account_guard on public.lizhi_finance_records;
create trigger lizhi_finance_account_guard before insert or update or delete on public.lizhi_finance_records
 for each row execute function public.lizhi_finance_account_guard();

create or replace function public.lizhi_finance_account_list(p_owner uuid,p_state text default 'active')
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if (select count(*) from public.lizhi_finance_records where user_id=p_owner)>5000 then raise exception 'ACCOUNTS_RESULT_LIMIT'; end if;
 if p_owner is null or p_state is null or p_state not in ('active','archived','deleted','all') then raise exception 'ACCOUNTS_INVALID_ARGS'; end if;
 with account_rows as (
  select r.*, case when r.deleted_at is not null or coalesce(r.payload->>'deletedAt','')<>'' then 'deleted'
   when r.payload->>'archived'='true' then 'archived' else 'active' end as state
  from public.lizhi_finance_records r where r.user_id=p_owner and r.kind='accounts'
 ), model as (
  select a.id,coalesce((a.payload->>'version')::bigint,1) as version,a.payload->>'name' as name,a.payload->>'type' as type,
   coalesce(a.payload->>'bankName','') as institution,coalesce(a.payload->>'currency','TWD') as currency,
   coalesce((a.payload->>'initialBalance')::numeric,0) as initial_balance,
   a.state,a.deleted_at,a.updated_at,
   a.state<>'deleted' and coalesce(a.payload->>'includeInAssets','true')<>'false' as include_in_assets,
   coalesce((a.payload->>'initialBalance')::numeric,0)+(select coalesce(sum(case
    when t.payload->>'type'='income' and t.payload->>'accountId'=a.id then (t.payload->>'amount')::numeric
    when t.payload->>'type'='expense' and t.payload->>'accountId'=a.id then -(t.payload->>'amount')::numeric
    when t.payload->>'type'='transfer' and t.payload->>'fromAccountId'=a.id then -(t.payload->>'amount')::numeric
    when t.payload->>'type'='transfer' and t.payload->>'toAccountId'=a.id then (t.payload->>'amount')::numeric
    when t.payload->>'type'='credit_card_payment' and coalesce(t.payload->>'fromAccountId',t.payload->>'accountId')=a.id then -(t.payload->>'amount')::numeric else 0 end),0)
    from public.lizhi_finance_records t where t.user_id=p_owner and t.kind='transactions' and t.deleted_at is null and coalesce(t.payload->>'deletedAt','')='') as balance,
   jsonb_build_object(
    'transactions',(select count(*) from public.lizhi_finance_records t where t.user_id=p_owner and t.kind='transactions' and a.id in(t.payload->>'accountId',t.payload->>'fromAccountId',t.payload->>'toAccountId')),
    'active_cards',(select count(*) from public.lizhi_finance_records c where c.user_id=p_owner and c.kind='creditCards' and c.deleted_at is null and coalesce(c.payload->>'deletedAt','')='' and coalesce(c.payload->>'archived','false')<>'true' and c.payload->>'linkedPaymentAccountId'=a.id),
    'active_goals',(select count(*) from public.lizhi_finance_goals g where g.user_id=p_owner and g.account_id=a.id and g.deleted_at is null)+(select count(*) from public.lizhi_finance_sinking_funds f where f.user_id=p_owner and f.account_id=a.id and f.deleted_at is null),
    'active_salary_plans',(select count(*) from public.lizhi_finance_salary_plans s where s.user_id=p_owner and s.deleted_at is null and exists(select 1 from jsonb_array_elements(s.lines) l where l->>'accountId'=a.id))
   ) as related
  from account_rows a where p_state='all' or a.state=p_state
 ) select coalesce(jsonb_agg(to_jsonb(m) order by m.id),'[]'::jsonb) into result from model m;
 if exists(select 1 from jsonb_array_elements(result) r where abs((r->>'balance')::numeric)>9007199254740991) then raise exception 'ACCOUNTS_BALANCE_OVERFLOW'; end if;
 return result;
end $$;
revoke all on function public.lizhi_finance_account_list(uuid,text) from public,anon,authenticated;
grant execute on function public.lizhi_finance_account_list(uuid,text) to service_role;

create or replace function public.lizhi_finance_account_write(
 p_owner uuid,p_request_id uuid,p_action text,p_account_id text,p_expected_version bigint,p_fields jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare prior record; row_data record; fields jsonb:=coalesce(p_fields,'{}'); intent jsonb; answer jsonb; account jsonb; v bigint; stamp timestamptz:=clock_timestamp(); aid text; k text; old_deleted boolean;
begin
 if p_owner is null or p_request_id is null or p_action is null or p_action not in('create','update','delete','restore','archive','sync_create','sync_update') or jsonb_typeof(fields)<>'object' then raise exception 'ACCOUNTS_INVALID_ARGS'; end if;
 if p_action is null or p_action not in('create','sync_create') and (p_account_id is null or length(p_account_id) not between 1 and 160 or p_expected_version is null or p_expected_version not between 1 and 9007199254740990) then raise exception 'ACCOUNTS_INVALID_ARGS'; end if;
 if p_action='create' and (p_account_id is not null or p_expected_version is not null) then raise exception 'ACCOUNTS_INVALID_ARGS'; end if;
 if p_action='sync_create' and (p_account_id is null or length(p_account_id) not between 1 and 160 or p_expected_version is not null) then raise exception 'ACCOUNTS_INVALID_ARGS'; end if;
 for k in select jsonb_object_keys(fields) loop
  if not (k in('name','type','bankName','includeInAssets') and p_action in('create','update','sync_create','sync_update') or k in('initialBalance','currency') and p_action in('create','sync_create') or k='last4' and p_action in('sync_create','sync_update') or k='archived' and p_action in('archive','sync_create','sync_update')) then raise exception 'ACCOUNTS_INVALID_ARGS'; end if;
 end loop;
 if p_action in('delete','restore') and fields<>'{}' then raise exception 'ACCOUNTS_INVALID_ARGS'; end if;
 if p_action='archive' and not(fields ? 'archived') then raise exception 'ACCOUNTS_INVALID_ARGS'; end if;
 if p_action in('update','sync_update') and fields='{}' then raise exception 'ACCOUNTS_INVALID_ARGS'; end if;
 if p_action in('create','sync_create') and not(fields ?& array['name','type','initialBalance','currency','includeInAssets']) then raise exception 'ACCOUNTS_INVALID_ARGS'; end if;
 if fields ? 'name' and (jsonb_typeof(fields->'name')<>'string' or length(btrim(fields->>'name')) not between 1 and 60) or
    fields ? 'type' and (jsonb_typeof(fields->'type')<>'string' or fields->>'type' not in('cash','bank','postal','ewallet','other')) or
    fields ? 'bankName' and (jsonb_typeof(fields->'bankName')<>'string' or length(fields->>'bankName')>60) or
    fields ? 'currency' and (jsonb_typeof(fields->'currency')<>'string' or fields->>'currency' !~ '^[A-Z]{3}$') or
    fields ? 'last4' and (jsonb_typeof(fields->'last4')<>'string' or fields->>'last4' !~ '^([0-9]{4})?$') or
    fields ? 'initialBalance' and (jsonb_typeof(fields->'initialBalance')<>'number' or fields->>'initialBalance' !~ '^[0-9]+$' or (fields->>'initialBalance')::numeric>1000000000000) or
    fields ? 'includeInAssets' and jsonb_typeof(fields->'includeInAssets')<>'boolean' or fields ? 'archived' and jsonb_typeof(fields->'archived')<>'boolean' then raise exception 'ACCOUNTS_INVALID_ARGS'; end if;
 intent:=jsonb_build_object('action',p_action,'id',p_account_id,'version',p_expected_version,'fields',fields);
 perform pg_advisory_xact_lock(hashtextextended('finance-account-owner:'||p_owner::text,0));
 select * into prior from public.lizhi_finance_account_requests where user_id=p_owner and request_id=p_request_id;
 if found then
  if prior.intent<>intent then raise exception 'ACCOUNTS_REQUEST_CONFLICT'; end if;
  return prior.receipt||jsonb_build_object('status','already_applied');
 end if;
 aid:=case when p_action='create' then gen_random_uuid()::text else p_account_id end;
 select * into row_data from public.lizhi_finance_records where user_id=p_owner and kind='accounts' and id=aid for update;
 if p_action in('create','sync_create') then
  if found then raise exception 'ACCOUNTS_VERSION_CONFLICT'; end if;
  account:=fields||jsonb_build_object('id',aid,'version',1,'archived',coalesce((fields->>'archived')::boolean,false),'createdAt',stamp,'updatedAt',stamp,'deletedAt',null);
  insert into public.lizhi_finance_records(user_id,kind,id,payload,created_at,updated_at) values(p_owner,'accounts',aid,account,stamp,stamp);
 else
  if not found then raise exception 'ACCOUNTS_NOT_FOUND'; end if;
  v:=coalesce((row_data.payload->>'version')::bigint,1);
  if v<>p_expected_version then raise exception 'ACCOUNTS_VERSION_CONFLICT'; end if;
  old_deleted:=row_data.deleted_at is not null or coalesce(row_data.payload->>'deletedAt','')<>'';
  if old_deleted and p_action<>'restore' then raise exception 'ACCOUNTS_DELETED'; end if;
  if not old_deleted and p_action='restore' then raise exception 'ACCOUNTS_NOT_DELETED'; end if;
  if p_action='delete' then
   select a into answer from jsonb_array_elements(public.lizhi_finance_account_list(p_owner,'all')) a where a->>'id'=aid;
   if (answer->'related'->>'active_cards')::bigint+(answer->'related'->>'active_goals')::bigint+(answer->'related'->>'active_salary_plans')::bigint>0 then raise exception 'ACCOUNTS_LINKED_ACTIVE'; end if;
  end if;
  account:=row_data.payload||fields||jsonb_build_object('version',v+1,'updatedAt',stamp);
  if p_action='delete' then account:=account||jsonb_build_object('deletedAt',stamp); end if;
  if p_action='restore' then account:=account||jsonb_build_object('deletedAt',null); end if;
  update public.lizhi_finance_records set payload=account,updated_at=greatest(stamp,created_at),deleted_at=case when p_action='delete' then stamp else null end where user_id=p_owner and kind='accounts' and id=aid;
 end if;
 select a into answer from jsonb_array_elements(public.lizhi_finance_account_list(p_owner,'all')) a where a->>'id'=aid;
 answer:=jsonb_build_object('status','applied','request_id',p_request_id,'action',p_action,'account',answer);
 insert into public.lizhi_finance_account_requests(user_id,request_id,intent,receipt) values(p_owner,p_request_id,intent,answer);
 return answer;
end $$;
revoke all on function public.lizhi_finance_account_write(uuid,uuid,text,text,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.lizhi_finance_account_write(uuid,uuid,text,text,bigint,jsonb) to service_role;

-- Relation writers take the same lock, closing delete-vs-new-link races.
create or replace function public.lizhi_finance_account_relation_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
declare a text; ids text[];
begin
 perform pg_advisory_xact_lock(hashtextextended('finance-account-owner:'||new.user_id::text,0));
 if new.deleted_at is not null then return new; end if;
 if tg_table_name='lizhi_finance_salary_plans' then
  select array_agg(l->>'accountId') into ids from jsonb_array_elements(new.lines) l;
 else ids:=array[new.account_id]; end if;
 foreach a in array coalesce(ids,array[]::text[]) loop
  if a is null or a='' then continue; end if;
  if not exists(select 1 from public.lizhi_finance_records where user_id=new.user_id and kind='accounts' and id=a and deleted_at is null and coalesce(payload->>'deletedAt','')='') then raise exception 'ACCOUNTS_INACTIVE_REFERENCE' using errcode='23514'; end if;
 end loop;
 return new;
end $$;
revoke all on function public.lizhi_finance_account_relation_guard() from public,anon,authenticated;
drop trigger if exists lizhi_finance_account_relation_guard on public.lizhi_finance_goals;
create trigger lizhi_finance_account_relation_guard before insert or update on public.lizhi_finance_goals for each row execute function public.lizhi_finance_account_relation_guard();
drop trigger if exists lizhi_finance_account_relation_guard on public.lizhi_finance_sinking_funds;
create trigger lizhi_finance_account_relation_guard before insert or update on public.lizhi_finance_sinking_funds for each row execute function public.lizhi_finance_account_relation_guard();
drop trigger if exists lizhi_finance_account_relation_guard on public.lizhi_finance_salary_plans;
create trigger lizhi_finance_account_relation_guard before insert or update on public.lizhi_finance_salary_plans for each row execute function public.lizhi_finance_account_relation_guard();

-- Browser identity is derived from a verified first-party JWT by PostgREST.
-- OAuth sessions are denied even if their subject belongs to an allowlisted owner.
create or replace function public.lizhi_finance_account_browser_write(
 p_request_id uuid,p_action text,p_account_id text,p_expected_version bigint,p_fields jsonb,p_session_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); claims jsonb:=coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
begin
 if uid is null or p_session_id is null or claims->>'session_id' is distinct from p_session_id::text or claims->>'sub' is distinct from uid::text or claims->>'aud' is distinct from 'authenticated' or claims->>'aal' is null or claims->>'aal' not in ('aal1','aal2') or public.lizhi_web_is_allowed() is distinct from true or claims ? 'client_id' or claims ? 'azp' or claims->>'is_anonymous'='true' then raise exception 'ACCOUNTS_FORBIDDEN' using errcode='42501'; end if;
 if p_action not in('sync_create','sync_update','delete','restore','archive') then raise exception 'ACCOUNTS_INVALID_ARGS'; end if;
 return public.lizhi_finance_account_write(uid,p_request_id,p_action,p_account_id,p_expected_version,p_fields);
end $$;
revoke all on function public.lizhi_finance_account_browser_write(uuid,text,text,bigint,jsonb,uuid) from public,anon;
grant execute on function public.lizhi_finance_account_browser_write(uuid,text,text,bigint,jsonb,uuid) to authenticated;
commit;
