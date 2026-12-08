#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
docker compose -p smartcart-local -f compose.local.yaml --profile ingestion down
echo 'SmartCart stopped. Local catalog and browser saves are retained.'
