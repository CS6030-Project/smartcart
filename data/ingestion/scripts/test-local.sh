#!/usr/bin/env bash
# Test in isolated Docker containers; never load fixtures into the app database.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT"
BASE="$ROOT/data/ingestion"
COL=smartcart-collector-local
LOAD=smartcart-loader-local
if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
    docker build -t "$COL" -f "$BASE/Dockerfile.collector" "$BASE"
    docker build -t "$LOAD" -f "$BASE/Dockerfile.loader" "$BASE"
else
    docker image inspect "$COL" "$LOAD" >/dev/null
    echo "Reusing existing Docker images."
fi
docker run --rm --init --shm-size=512m --network none \
  -e RUN_BROWSER_SMOKE=1 --entrypoint python -v "$BASE:/app:ro" "$COL" \
  -m unittest discover -s tests -v
TEST_ID="smartcart-it-$(date +%s)-$$"
mkdir -p "$ROOT/.local"
TMP="$(mktemp -d "$ROOT/.local/test-ingestion.XXXXXX")"
chmod 755 "$TMP"
cleanup() {
  docker rm -f "$TEST_ID-db" >/dev/null 2>&1 || true
  docker network rm "$TEST_ID" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT
# Generate deterministic fixtures via existing collector/manifest path.
docker run --rm --network none --user "$(id -u):$(id -g)" --entrypoint python \
  -v "$BASE:/app:ro" -v "$TMP:/output" "$COL" \
  -m tests.create_offline_batch --output-dir /output
docker network create "$TEST_ID" >/dev/null
docker run -d --name "$TEST_ID-db" --network "$TEST_ID" \
  -e POSTGRES_DB=smartcart -e POSTGRES_USER=smartcart -e POSTGRES_PASSWORD=integration-only \
  --tmpfs /var/lib/postgresql/data postgres:16 >/dev/null
for attempt in $(seq 1 40); do
  if docker exec "$TEST_ID-db" pg_isready -h 127.0.0.1 -U smartcart -d smartcart >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$TEST_ID-db" pg_isready -h 127.0.0.1 -U smartcart -d smartcart
for pass in 1 2; do
  docker run --rm --network "$TEST_ID" -v "$BASE:/app:ro" -v "$TMP:/output:ro" \
    -e DB_HOST="$TEST_ID-db" -e DB_PORT=5432 -e DB_NAME=smartcart \
    -e DB_USER=smartcart -e DB_PASSWORD=integration-only "$LOAD" \
    --manifest-uri /output/manifests/ci-offline-batch.json
done
RESULT="$(docker exec "$TEST_ID-db" psql -U smartcart -d smartcart -Atc 'SELECT (SELECT count(*) FROM catalog.api_product_offers), (SELECT count(*) FROM catalog.product_variants);')"
[[ "$RESULT" == '3|1' ]] || { echo "Unexpected replay result: $RESULT" >&2; exit 1; }
echo 'PASS: offline tests, Chromium launch, PostgreSQL load, idempotent replay (3 offers, 1 variant).'
