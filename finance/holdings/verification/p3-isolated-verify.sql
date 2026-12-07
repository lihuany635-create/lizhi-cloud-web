-- Disposable PostgreSQL ONLY. Never against production.
\set ON_ERROR_STOP on
\ir p1-isolated-verify.sql
do $$ begin if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if; end $$;
\ir ../sql/p3-holdings-writes-candidate.sql
\ir ../sql/p3-holdings-writes-candidate.sql
create temp table p3_ledger_before as select count(*) as n,md5(string_agg(to_jsonb(r)::text,'' order by user_id,kind,id)) as digest from public.lizhi_finance_records r;
set role service_role;
do $$
declare a uuid:='11111111-1111-4111-8111-111111111111';
declare b uuid:='22222222-2222-4222-8222-222222222222';
declare req uuid:='33333333-3333-4333-8333-333333333333';
declare x jsonb; declare y jsonb; declare hid text; declare bad jsonb;
begin
 x:=public.lizhi_finance_holding_write(a,req,'create',null,null,'{"code":"00679b","shares":1000,"avg_cost":90.1234,"tax_category":"exempt"}');
 hid:=x->'holding'->>'id';
 if (x->'holding'->>'version')::int<>1 or x->'holding'->>'code'<>'00679B' or x->'holding'->>'name'<>''
  or x->'holding' ? 'user_id' or x->'holding' ? 'note' then raise exception 'FAIL create/receipt'; end if;
 y:=public.lizhi_finance_holding_write(a,req,'create',null,null,'{"tax_category":"exempt","avg_cost":90.1234,"shares":1000,"code":"00679B","name":""}');
 if y->>'status'<>'already_applied' or y->'holding'<>x->'holding' then raise exception 'FAIL durable replay';end if;
 if (select count(*) from public.lizhi_finance_holding_requests where user_id=a and request_id=req)<>1 then raise exception 'FAIL duplicate request persisted';end if;
 begin
  perform public.lizhi_finance_holding_write(a,req,'create',null,null,'{"code":"00679B","shares":2000,"avg_cost":90.1234,"tax_category":"exempt"}');
  raise exception 'FAIL changed intent accepted';
 exception when unique_violation then null;end;
 y:=public.lizhi_finance_holding_write(a,'44444444-4444-4444-8444-444444444444','update',hid,1,'{"shares":2000,"name":"測試名稱"}');
 if (y->'holding'->>'version')::int<>2 or (y->'holding'->>'shares')::int<>2000 or y->'holding'->>'tax_category'<>'exempt' then raise exception 'FAIL partial update';end if;
 begin
  perform public.lizhi_finance_holding_write(a,'55555555-5555-4555-8555-555555555555','update',hid,1,'{"shares":3}');
  raise exception 'FAIL stale CAS';
 exception when serialization_failure then null;end;
 begin
  perform public.lizhi_finance_holding_write(b,'55555555-5555-4555-8555-555555555555','update',hid,2,'{"shares":3}');
  raise exception 'FAIL cross owner';
 exception when no_data_found then null;end;
 -- Replaying create after a later edit yields the immutable original v1 receipt.
 y:=public.lizhi_finance_holding_write(a,req,'create',null,null,'{"code":"00679B","shares":1000,"avg_cost":90.1234,"tax_category":"exempt"}');
 if y->>'status'<>'already_applied' or (y->'holding'->>'version')::int<>1 then raise exception 'FAIL immutable receipt';end if;
 for bad in select v from (values
  ('{"owner_id":"x"}'::jsonb),('{"user_id":"x"}'::jsonb),('{"note":"private"}'::jsonb),('{"version":50}'::jsonb),
  ('{"shares":0}'::jsonb),('{"shares":1.5}'::jsonb),('{"shares":"2"}'::jsonb),('{"shares":1000000001}'::jsonb),
  ('{"avg_cost":0}'::jsonb),('{"avg_cost":1.12345}'::jsonb),('{"tax_category":null}'::jsonb),('{"code":"SQL"}'::jsonb),
  ('{}'::jsonb)) as bads(v) loop
  begin
   perform public.lizhi_finance_holding_write(a,'66666666-6666-4666-8666-666666666666','update',hid,2,bad);
   raise exception 'FAIL invalid fields accepted: %',bad;
  exception when invalid_parameter_value then null;end;
 end loop;
 y:=public.lizhi_finance_holding_write(a,'77777777-7777-4777-8777-777777777777','delete',hid,2,'{}');
 if y->'holding'->>'deleted_at' is null or (y->'holding'->>'version')::int<>3 then raise exception 'FAIL soft delete';end if;
 y:=public.lizhi_finance_holding_write(a,'77777777-7777-4777-8777-777777777777','delete',hid,2,'{}');
 if y->>'status'<>'already_applied' then raise exception 'FAIL delete replay';end if;
 begin
  perform public.lizhi_finance_holding_write(a,'88888888-8888-4888-8888-888888888888','update',hid,3,'{"shares":4}');
  raise exception 'FAIL revive tombstone';
 exception when check_violation then null;end;
 if not exists(select 1 from public.lizhi_finance_holdings where user_id=a and id=hid and deleted_at is not null) then raise exception 'FAIL tombstone missing';end if;
end $$;
reset role;
do $$
begin
 if has_function_privilege('anon','public.lizhi_finance_holding_write(uuid,uuid,text,text,bigint,jsonb)','execute')
  or has_function_privilege('authenticated','public.lizhi_finance_holding_write(uuid,uuid,text,text,bigint,jsonb)','execute')
  or has_table_privilege('authenticated','public.lizhi_finance_holding_requests','select')
  or has_table_privilege('service_role','public.lizhi_finance_holding_requests','update') then raise exception 'FAIL exposure';end if;
 if (select n from p3_ledger_before)<>(select count(*) from public.lizhi_finance_records) or
  (select digest from p3_ledger_before)<>(select md5(string_agg(to_jsonb(r)::text,'' order by user_id,kind,id)) from public.lizhi_finance_records r) then raise exception 'FAIL ledger changed';end if;
 begin
  delete from public.lizhi_finance_holdings where id='legacy-1';
  raise exception 'FAIL privileged hard delete';
 exception when insufficient_privilege then null;end;
end $$;
set role authenticated;
set "request.jwt.claim.sub"='11111111-1111-4111-8111-111111111111';
set "test.allowed"='true';
do $$ begin
 begin
  update public.lizhi_finance_holdings set deleted_at=null,version=version+1 where id='h1';
  raise exception 'FAIL browser fresh-version resurrection';
 exception when check_violation then null;end;
 begin
  perform public.lizhi_finance_holding_write('11111111-1111-4111-8111-111111111111','99999999-9999-4999-8999-999999999999','delete','legacy-1',1,'{}');
  raise exception 'FAIL authenticated calls service RPC';
 exception when insufficient_privilege then null;end;
end $$;
reset role;
select 'HOLDINGS_P3_ISOLATED_VERIFY_PASS' as result;
