#!/usr/bin/env bash
# Local Docker collection + validated load. No cloud calls or volume deletion.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT"
BASE="$ROOT/data/ingestion"
MAX_RECORDS="${1:-500}"
MODE="${2:-category}"
if [[ $# -gt 2 || ! "$MAX_RECORDS" =~ ^[1-9][0-9]*$ || ( "$MODE" != seeds && "$MODE" != category ) ]]; then
  echo "Usage: $0 [max_records] [seeds|category]" >&2; exit 2
fi
RUN_ID="local-$(date -u +%Y%m%dT%H%M%S)-$$"
OUT="$ROOT/.local/ingestion"
[[ -f .env ]] || { echo 'Missing .env; run start-local.sh first.' >&2; exit 1; }
set -a
source ./.env
set +a
: "${POSTGRES_DB:?}" "${POSTGRES_USER:?}" "${POSTGRES_PASSWORD:?}"
mkdir -p "$OUT"
docker compose up -d --wait postgres
for image in smartcart-collector-local smartcart-loader-local; do
  docker image inspect "$image" >/dev/null || { echo 'Build images with start-local.sh first.' >&2; exit 1; }
done
docker run --rm --init --shm-size=512m --user "$(id -u):$(id -g)" -e HOME=/tmp -e "SMARTCART_WORKERS=${SMARTCART_WORKERS:-3}" \
  -v "$BASE:/app:ro" -v "$OUT:/output" smartcart-collector-local \
  --source scrape --max-records "$MAX_RECORDS" \
  --discovery-mode "$MODE" --run-id "$RUN_ID" --output-dir /output
MANIFEST="/output/manifests/$RUN_ID.json"
docker run --rm -v "$BASE:/app:ro" -v "$OUT:/output:ro" smartcart-loader-local --manifest-uri "$MANIFEST" --dry-run
# Print batch coverage before updating the local database.
docker run --rm --entrypoint python -v "$OUT:/output:ro" \
  -v "$BASE:/app:ro" smartcart-collector-local \
  /app/scripts/report.py "$MANIFEST"
if [[ "${COLLECT_ONLY:-0}" == 1 ]]; then
  echo "Collected and verified without database writes: $OUT/manifests/$RUN_ID.json"
  exit 0
fi
# Use Compose's actual network, including on native Linux (no host gateway needed).
DB_CONTAINER="$(docker compose ps -q postgres)"
NETWORK="$(docker inspect --format '{{range $k,$v := .NetworkSettings.Networks}}{{$k}}{{end}}' "$DB_CONTAINER")"
docker run --rm --network "$NETWORK" -v "$BASE:/app:ro" -v "$OUT:/output:ro" \
  -e DB_HOST=postgres -e DB_PORT=5432 -e DB_NAME="$POSTGRES_DB" \
  -e DB_USER="$POSTGRES_USER" -e DB_PASSWORD="$POSTGRES_PASSWORD" \
  smartcart-loader-local --manifest-uri "$MANIFEST"
echo "Loaded locally. Manifest: $OUT/manifests/$RUN_ID.json"
