#!/usr/bin/env bash
# Start the isolated local SmartCart product. Optional ingestion never touches cloud data.
set -euo pipefail
cd "$(dirname "$0")"
if [[ $# -gt 1 || ( $# -eq 1 && "$1" != --ingest ) ]]; then
  echo 'Usage: bash start.sh [--ingest]' >&2; exit 2
fi
if ! docker compose version >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
  echo 'Install and open Docker Desktop (or Docker Engine with Compose v2), then retry.' >&2; exit 1
fi
compose=(docker compose -p smartcart-local -f compose.local.yaml)
"${compose[@]}" up --build -d --wait --wait-timeout 240
printf '\nSmartCart is ready: http://127.0.0.1:3000\nStop with: bash stop.sh\n'
if [[ ${1:-} == --ingest ]]; then
  echo 'Refreshing the LOCAL catalog. Retailer collection can take 20–30 minutes or longer.'
  run_id="local-$(date -u +%Y%m%dT%H%M%S)-$$"
  "${compose[@]}" --profile ingestion build collector loader
  "${compose[@]}" --profile ingestion run --rm --no-deps --user 0 --entrypoint /bin/sh collector -c 'chown appuser:appuser /output'
  "${compose[@]}" --profile ingestion run --rm --no-deps collector --source scrape --max-records 500 --discovery-mode category --run-id "$run_id" --output-dir /output
  "${compose[@]}" --profile ingestion run --rm --no-deps loader --manifest-uri "/output/manifests/$run_id.json" --dry-run
  "${compose[@]}" --profile ingestion run --rm --no-deps loader --manifest-uri "/output/manifests/$run_id.json"
  echo 'Local catalog refreshed.'
fi
