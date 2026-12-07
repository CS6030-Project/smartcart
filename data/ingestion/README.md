# Product ingestion

Five categories: televisions, refrigerators, dishwashers, washing machines and air conditioners. Ten configured adapters: Abt, Electronic Express, ABC Warehouse, P.C. Richard, BrandsMart, Walmart, Best Buy, Home Depot, Lowe’s and NFM.

## Docker setup

From the repository root, keep `.env` (create from `.env.example` if missing; set the local DB password). Use `POSTGRES_PORT=5433` if port 5432 is occupied.

```bash
bash data/ingestion/scripts/start-local.sh
SKIP_BUILD=1 bash data/ingestion/scripts/test-local.sh
bash data/ingestion/scripts/local_ingest.sh
bash data/ingestion/scripts/stop-local.sh
```

`local_ingest.sh [max_records] [seeds|category]` defaults to `500 category`. No retailer environment variables or CLI list. `config.yaml` is the only source configuration. Before live runs, confirm site terms and data-use permission; disable a source there if needed. Public HTTP responses and robots rules alone do not grant permission. Do not collect from sources that prohibit the intended use without permission.

- Existing worker images are reused and local code is mounted read-only. Run `REBUILD=1 bash data/ingestion/scripts/start-local.sh` only after dependency/image changes.
- `COLLECT_ONLY=1` skips DB writes. Manifests/reports use `.local/ingestion/`. Run `scripts/verify.sql` in pgAdmin for latest-run coverage.
- Temporary worker containers and isolated test resources are removed automatically. `REMOVE_WORKER_IMAGES=1 bash data/ingestion/scripts/stop-local.sh` removes only worker images after use; future runs must rebuild them. Never delete PostgreSQL volumes to free storage.

## Collection

One Playwright engine; seed and category discovery; model/price validation; overlap-first selection (25 models/category, up to 500 offers). Missing or conflicting identity/price rejects a listing. Optional missing specs stay unknown. 404 skips a page; robots denial, access challenge, 401/403/429 or navigation failure stops that source, not other sources. A zero-valid-record run publishes no batch; prior data remains intact and timestamps are not refreshed. Actual catalog volume depends on website access and matching products.

Local diagnostics established repeatable product candidates from Abt and Electronic Express in five categories, four from ABC Warehouse, and preliminary TV evidence from P.C. Richard and BrandsMart. Walmart encountered challenges, Best Buy navigation errors, and Home Depot, Lowe’s and NFM access failures. Registered adapters are not certified live integrations.

## Structure

`collector/` browser/discovery/extraction; `common/` normalization; `loader/` + `sql/` verified transactional upserts; `scripts/` local operations; `tests/` offline fixtures.

Cloud and local use the same code. See [deployment](../../docs/deployment-runbook.md) for GCP settings. Tests use disposable fixtures, never the live catalog.

Local category collection uses three concurrent browser workers by default (one request at a time per retailer). Use `SMARTCART_WORKERS=2 bash data/ingestion/scripts/local_ingest.sh` if memory is tight. Cloud jobs use the YAML default of one until measured.
