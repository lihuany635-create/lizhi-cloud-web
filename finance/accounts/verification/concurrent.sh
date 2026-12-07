#!/usr/bin/env bash
# Disposable loopback database ONLY. No production access is supported.
set -euo pipefail
: "${PGHOST:?}" "${PGDATABASE:?}"
[[ "$PGHOST" == '127.0.0.1' && "$PGDATABASE" == 'finance_account_isolated' ]] || { echo 'ISOLATED_DATABASE_REQUIRED'; exit 2; }
root="$(cd "$(dirname "$0")/../../.." && pwd)"
psql -X -v ON_ERROR_STOP=1 -f "$root/finance/budget/verification/p1-isolated-fixture.sql" >/dev/null
psql -X -v ON_ERROR_STOP=1 -c 'create role service_role nologin bypassrls;' >/dev/null
psql -X -v ON_ERROR_STOP=1 -f "$root/finance/goals/sql/p1-goals-candidate.sql" >/dev/null
psql -X -v ON_ERROR_STOP=1 -f "$root/finance/goals/sql/p2-salary-sinking-candidate.sql" >/dev/null
psql -X -v ON_ERROR_STOP=1 -f "$root/finance/accounts/sql/account-management-candidate.sql" >/dev/null
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
create="select public.lizhi_finance_account_write('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-000000000001','create',null,null,'{\"name\":\"Isolated\",\"type\":\"bank\",\"initialBalance\":100,\"currency\":\"TWD\",\"includeInAssets\":true}');"
psql -X -At -v ON_ERROR_STOP=1 -c "$create" > "$work/a" & pid1=$!
psql -X -At -v ON_ERROR_STOP=1 -c "$create" > "$work/b" & pid2=$!
wait "$pid1"; wait "$pid2"
cat "$work/a" "$work/b" | python3 -c 'import sys,json; r=[json.loads(x) for x in sys.stdin if x.strip()]; assert sorted(x["status"] for x in r)==["already_applied","applied"]; assert len({x["account"]["id"] for x in r})==1'
aid="$(psql -X -At -c "select id from public.lizhi_finance_records where kind='accounts' and payload->>'name'='Isolated'")"
# Two simultaneous updates against version 1: exactly one may commit.
cas1="select public.lizhi_finance_account_write('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-000000000002','update','$aid',1,'{\"name\":\"first\"}');"
cas2="select public.lizhi_finance_account_write('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-000000000003','update','$aid',1,'{\"name\":\"second\"}');"
psql -X -At -v ON_ERROR_STOP=1 -c "$cas1" > "$work/c" 2>&1 & pid1=$!
psql -X -At -v ON_ERROR_STOP=1 -c "$cas2" > "$work/d" 2>&1 & pid2=$!
set +e; wait "$pid1"; s1=$?; wait "$pid2"; s2=$?; set -e
[[ "$s1" -eq 0 && "$s2" -ne 0 || "$s2" -eq 0 && "$s1" -ne 0 ]]
grep -q 'ACCOUNTS_VERSION_CONFLICT' "$work/c" "$work/d"
# A transaction waiting behind archive must see the archived state after acquiring the lock.
psql -X -At -v ON_ERROR_STOP=1 -c "begin; select public.lizhi_finance_account_write('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-000000000004','archive','$aid',2,'{\"archived\":true}'); select pg_sleep(1); commit;" > "$work/archive" & pid1=$!
# Wait until the archive transaction holds its lock; no timing-only success claim.
for i in $(seq 1 100); do
 locked="$(psql -X -At -c "select count(*) from pg_locks where locktype='advisory' and granted")"
 [[ "$locked" -gt 0 ]] && break
 sleep 0.02
done
[[ "$locked" -gt 0 ]]
set +e
psql -X -At -v ON_ERROR_STOP=1 -c "insert into public.lizhi_finance_records(user_id,kind,id,payload) values('11111111-1111-4111-8111-111111111111','transactions','archived-race','{\"type\":\"expense\",\"amount\":1,\"accountId\":\"$aid\"}');" > "$work/tx" 2>&1
s1=$?; set -e; wait "$pid1"
[[ "$s1" -ne 0 ]]; grep -q 'ACCOUNTS_INACTIVE_REFERENCE' "$work/tx"
echo ACCOUNT_CONCURRENT_REPLAY_CAS_ARCHIVE_PASS
