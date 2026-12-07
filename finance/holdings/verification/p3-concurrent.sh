#!/usr/bin/env bash
# Disposable CI database ONLY. Requires p3-isolated-verify.sql already applied.
set -euo pipefail
task_dir=$(mktemp -d)
trap 'rm -rf "$task_dir"' EXIT
cat > "$task_dir/request.sql" <<'SQL'
select public.lizhi_finance_holding_write(
 '11111111-1111-4111-8111-111111111111','abcdefab-cdef-4abc-8def-abcdefabcdef',
 'create',null,null,'{"code":"0050","shares":1000,"avg_cost":90,"tax_category":"auto"}');
SQL
cat > "$task_dir/first.sql" <<'SQL'
begin;
select pg_advisory_xact_lock(hashtextextended('11111111-1111-4111-8111-111111111111:abcdefab-cdef-4abc-8def-abcdefabcdef',0));
select pg_sleep(0.3);
SQL
cat "$task_dir/request.sql" >> "$task_dir/first.sql"
printf '\ncommit;\n' >> "$task_dir/first.sql"
psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d finance_holdings_disposable -f "$task_dir/first.sql" > "$task_dir/a" &
first_pid=$!
sleep 0.05
psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d finance_holdings_disposable -f "$task_dir/request.sql" > "$task_dir/b" &
second_pid=$!
wait "$first_pid"
wait "$second_pid"
test "$(cat "$task_dir/a" "$task_dir/b" | grep -c '"status": "applied"')" = 1
test "$(cat "$task_dir/a" "$task_dir/b" | grep -c '"status": "already_applied"')" = 1
psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d finance_holdings_disposable <<'SQL'
do $$ begin
 if (select count(*) from public.lizhi_finance_holding_requests where request_id='abcdefab-cdef-4abc-8def-abcdefabcdef')<>1 or
 (select count(*) from public.lizhi_finance_holdings where id=(select receipt->'holding'->>'id' from public.lizhi_finance_holding_requests where request_id='abcdefab-cdef-4abc-8def-abcdefabcdef'))<>1
 then raise exception 'concurrent duplicate write';end if;
end $$;
SQL
echo HOLDINGS_P3_CONCURRENT_PASS
