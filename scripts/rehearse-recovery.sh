#!/usr/bin/env bash
# Disposable database and private files only. No external database credentials are used.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
unset PGHOSTADDR PGSERVICE PGOPTIONS PGSERVICEFILE PGDATABASE PGSSLROOTCERT PGSSLCERT PGSSLKEY
export PGHOST=127.0.0.1 PGUSER=academy_drill PGSSLMODE=disable
export PGPORT="$(node -e "const server=require('node:net').createServer(); server.listen(0,'127.0.0.1',()=>{console.log(server.address().port);server.close()})")"
export PGPASSWORD="$(node -p "require('node:crypto').randomBytes(24).toString('hex')")"
export DRILL_PASSWORD="$(node -p "require('node:crypto').randomBytes(18).toString('hex')")"
export JWT_SECRET="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")"
export DB_INIT_MODE=migrate RUN_DATABASE_SEED=false EMAIL_PROVIDER=disabled
unset ALLOW_START_WITH_DB_INIT_FAILURE
work="$(mktemp -d /tmp/academy-drill.XXXXXXXX)"
work="$(cd "$work" && pwd -P)"
export FIXTURE_STORE="$work/private"
cleanup() {
  if [ -f "$work/cluster/postmaster.pid" ]; then
    pg_ctl -D "$work/cluster" -w -m fast stop >/dev/null || return 1
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
export MFA_ENFORCE_AFTER=''
printf '%s\n' "$PGPASSWORD" > "$work/pass"
initdb -D "$work/cluster" -E UTF8 --locale=C --auth-host=scram-sha-256 --auth-local=trust \
  -U "$PGUSER" --pwfile="$work/pass" >/dev/null
pg_ctl -D "$work/cluster" -o "-k $work -h $PGHOST -p $PGPORT" -l "$work/postgres.log" -w start >/dev/null
base="postgresql://$PGUSER:$PGPASSWORD@$PGHOST:$PGPORT"
db() { export DATABASE_URL="$base/$1"; }
start() { node scripts/init-db.js >"$work/start.log" 2>&1 || { tail -20 "$work/start.log"; return 1; }; }
manifest() { node scripts/recovery-fixture.js manifest > "$work/$1.json"; }
for name in academy_empty academy_original academy_restored academy_family_test academy_mfa_test academy_zoho_test; do
  createdb "$name"
done

db academy_empty
start
echo 'PASS  Empty database migrates'
mkdir "$FIXTURE_STORE"
cp -R prisma "$work/previous"
# Leave out the last migration to exercise upgrading an existing installation.
last="$(find "$work/previous/migrations" -mindepth 1 -maxdepth 1 -type d | sort | tail -1)"
test -n "$last"
mv "$last" "$work/held"
db academy_original
node_modules/.bin/prisma migrate deploy --schema="$work/previous/schema.prisma" > "$work/older.log"
node scripts/recovery-fixture.js seed
manifest before
start
start
node scripts/backfill-families.js > "$work/preview.json"
node -e 'const r=require(process.argv[1]); if(!r.issues.some(i=>i.type==="shared_phone")) throw Error("Missing shared phone"); if(!r.issues.some(i=>i.type==="missing_guardian_phone" && i.guardianId==="demo-secondary")) throw Error("Missing guardian phone was overlooked"); console.log(JSON.stringify(r))' "$work/preview.json"
manifest after
cmp "$work/before.json" "$work/after.json"
echo 'PASS  Older database upgrades, two starts and read-only preview preserve records'

pg_dump -Fc -f "$work/db.dump" academy_original
tar -cf "$work/files.tar" -C "$work" private
mv "$FIXTURE_STORE" "$work/original-private"
begin="$(node -p 'Date.now()')"
pg_restore --exit-on-error --no-owner --no-privileges -d academy_restored "$work/db.dump"
tar -xpf "$work/files.tar" -C "$work"
db academy_restored
start
manifest restored
cmp "$work/after.json" "$work/restored.json"
elapsed="$(( $(node -p 'Date.now()') - begin ))"
echo "PASS  Restore and restart in ${elapsed}ms. Families, account roles, receipts, certificates and file hashes and permissions match."
if [ "${BROWSER_SMOKE:-0}" = 1 ]; then
  node scripts/family-browser-smoke.js
  # Restart the known build on the restored database and check that the edit survives.
  manifest edited
  start
  node scripts/family-browser-smoke.js --verify-restart
  manifest restarted
  cmp "$work/edited.json" "$work/restarted.json"
  echo 'PASS  Edited household and files survived the fallback restart'
fi
# Use a non-existent database on this cluster. Skip mode must still fail closed.
db academy_unavailable
if DB_INIT_MODE=skip node scripts/init-db.js > "$work/error.log" 2>&1; then
  echo 'Expected an unavailable database to block startup' >&2
  exit 1
fi
echo 'PASS  Startup refused an unavailable database'
db academy_family_test
start
FAMILY_INTEGRATION_TESTS=1 node_modules/.bin/vitest run tests/family-integration.test.ts
FAMILY_INTEGRATION_TESTS=1 node_modules/.bin/vitest run tests/registration-access.test.ts
db academy_mfa_test
start
MFA_INTEGRATION_TESTS=1 node_modules/.bin/vitest run --exclude tests/family-integration.test.ts --exclude tests/zoho-persistence.test.ts
db academy_zoho_test
start
ZOHO_INTEGRATION_TESTS=1 node_modules/.bin/vitest run tests/zoho-persistence.test.ts
