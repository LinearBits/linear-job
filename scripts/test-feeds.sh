#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
source ../linear-bits-oss/scripts/test-postgres.sh
test_postgres_select
if [[ -z "$test_postgres_bin" ]]; then
  echo 'make test-feeds requires native PostgreSQL 18.' >&2
  exit 1
fi

state="$(mktemp -d "${TMPDIR:-/tmp}/linear-job-feeds.XXXXXXXX")"
cleanup() {
  test_postgres_stop_native || return 1
  rm -rf -- "$state"
}
trap cleanup EXIT
password="$(openssl rand -hex 24)"
test_postgres_start_native "$state" feed_test "$password" linear_job_feed_test
export PGPASSWORD="$password"
export TEST_DATABASE_URL="postgres://feed_test@127.0.0.1:$test_postgres_port/linear_job_feed_test?sslmode=disable"
unset DATABASE_URL APP_ENV MIGRATIONS_DIR LIVE_JOB_SOURCE_TEST PGSERVICE PGSERVICEFILE
export PLATFORM_ADMIN_EMAIL=admin@example.test
SECRETS_ENCRYPTION_KEY="$(openssl rand -base64 32)"
CREDENTIAL_SIGNING_KEY="$(openssl rand -hex 32)"
export SECRETS_ENCRYPTION_KEY CREDENTIAL_SIGNING_KEY
GOWORK=off go -C backend test -count=1 -race -tags=feedintegration -run '^TestProviderPersistence$' -v ./jobs/ingest
