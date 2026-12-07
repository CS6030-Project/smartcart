#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT"
docker compose stop postgres
# Named PostgreSQL volume and .local/ingestion files are retained.
if [[ "${REMOVE_WORKER_IMAGES:-0}" == 1 ]]; then
  for image in smartcart-collector-local smartcart-loader-local; do
    if docker image inspect "$image" >/dev/null 2>&1; then docker image rm "$image"; fi
  done
fi
