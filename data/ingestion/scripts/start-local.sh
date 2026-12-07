#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT"
if [[ ! -f .env ]]; then
  echo 'Create .env from .env.example, set POSTGRES_PASSWORD and (if needed) POSTGRES_PORT.' >&2
  exit 1
fi
docker compose up -d --wait postgres
for worker in collector loader; do
  image="smartcart-$worker-local"
  if [[ "${REBUILD:-0}" == 1 ]] || ! docker image inspect "$image" >/dev/null 2>&1; then
    docker build -t "$image" -f "data/ingestion/Dockerfile.$worker" data/ingestion
  else
    echo "Reusing $image"
  fi
done
echo 'PostgreSQL and worker images ready.'
