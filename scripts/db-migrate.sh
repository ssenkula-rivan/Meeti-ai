#!/usr/bin/env bash
set -euo pipefail

COMPOSE="${COMPOSE:-docker compose}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
SERVICE="${POSTGRES_SERVICE:-postgres}"
PG_DB="${PG_DB:-meeting_ai}"
PG_USER="${PG_USER:-postgres}"
MIGRATIONS_DIR="${MIGRATIONS_DIR:-packages/database/migrations}"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

psql_run() {
  $COMPOSE -f "$COMPOSE_FILE" exec -T "$SERVICE" \
    psql -U "$PG_USER" -d "$PG_DB" -v ON_ERROR_STOP=1 "$@"
}

$COMPOSE -f "$COMPOSE_FILE" up -d "$SERVICE"

psql_run -c "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())"

applied_count=0
skipped_count=0
for file in "$MIGRATIONS_DIR"/*.sql; do
  name="$(basename "$file")"
  applied="$(psql_run -tAc "SELECT 1 FROM schema_migrations WHERE name = '$name'")"
  if [ "$applied" = "1" ]; then
    echo "already applied: $name"
    skipped_count=$((skipped_count + 1))
    continue
  fi
  echo "applying: $name"
  psql_run --single-transaction < "$file"
  psql_run -c "INSERT INTO schema_migrations (name) VALUES ('$name') ON CONFLICT (name) DO NOTHING"
  applied_count=$((applied_count + 1))
done

psql_run -c "SELECT name, applied_at FROM schema_migrations ORDER BY name"
echo "migrations applied: $applied_count, already present: $skipped_count"
