# Operations

## Schema migration (before starting the refined API)

With the ingestion schedule paused, run `data/ingestion/sql/003_api_contract.sql` in the existing Cloud SQL database as the schema owner, in a transaction (`BEGIN;` then file contents, then `COMMIT;`). This additive migration creates reviewed variant attributes and evidence, seeds seven previously researched corrections, adds a category index, and appends `verified_specifications` to the API view. No listing prices, timestamps, raw observations or provenance change. It is idempotent and the loader reapplies it. Do **not** rerun `scripts/reconcile-catalog.sql` (one-time historical enrichment) or recollect data. Verify:

```sql
SELECT count(*) FROM catalog.api_product_offers;
SELECT manufacturer_model, verified_specifications, specification_evidence
FROM catalog.product_variants WHERE verified_specifications <> '{}'::jsonb;
```

Expected from the December 7 snapshot: 296 offers; seven reviewed variants. Check the count again if ingestion has run since then.

## Tests

```bash
mvn -B -f backend/smartcart-api/pom.xml test
bash run-tests.sh
```

CI executes PostgreSQL integration tests using a disposable `smartcart_test` DB, never Cloud SQL. `make test` also runs ingestion tests. After local startup, import [SmartCart.postman_collection.json](SmartCart.postman_collection.json) and run all requests. Do not include tokens or DB passwords in exported results.

## Local API with the actual Cloud SQL catalog

This is read-only API testing against the existing cloud catalog, not another ingestion. Use native Java/Maven, not an externally exposed local server. You need Cloud SQL Client IAM and the existing PostgreSQL credentials. The Java Cloud SQL Connector uses Application Default Credentials; no authorized network or downloaded service-account key is needed for the existing public-IP instance.

```bash
gcloud auth application-default login
gcloud auth application-default set-quota-project smartcart-cs6030
export SPRING_PROFILES_ACTIVE=db,local-test
export DB_URL='jdbc:postgresql:///smartcart?cloudSqlInstance=smartcart-cs6030:us-central1:smartcart-pg-dev&socketFactory=com.google.cloud.sql.postgres.SocketFactory'
export DB_USER=smartcart
read -rs -p 'Cloud SQL password: ' DB_PASSWORD; echo
export DB_PASSWORD
mvn -f backend/smartcart-api/pom.xml spring-boot:run
```

Use the actual secret value locally; do not paste it into chat, shell history, source or Postman. The existing database owner is used for this dev test, but the API connection pool is read-only. Use a dedicated SELECT-only role for deployed API access (see below).

`local-test` binds to `127.0.0.1` and skips token authentication for local Postman requests only. It is rejected on Cloud Run. Never use it for a remote deployment. For your existing local Docker database instead, `make api` uses `.env` with the same loopback profile.

## Catalog and ingestion

`product_variants`: unique normalized brand/model/category, reviewed JSONB attributes and evidence. `retailer_listings`: observed specifications, price, URL, condition, availability, GTIN and timestamps. `ingestion_runs`: batch and diagnostics. `api_product_offers`: read-only projection including both provenance types. `fresh_retailer_offers`: observations within 48 hours, independent of collection method. Unknown attributes remain unknown. The API merges consistent observations at read time and applies reviewed variant-level overrides; raw observations remain unchanged. No full materialized canonical catalog yet.

The historical reconciliation script preserves original observation times; `source_type` is administrative provenance, not a matching filter. The loader verifies manifest count, SHA-256 and age before transactional URL-keyed UPSERTs. The collector uploads gzip JSONL to `raw/YYYY-MM-DD/RUN_ID/` and publishes `manifests/RUN_ID.json` last; Workflows waits for collection, then passes the exact manifest to loader. GCS raw retention defaults to 10 days. Empty collections leave the previous catalog intact.

Ten configured adapters; five categories. December 6 cloud run: 212 scraped offers, 125 models, five contributing retailers; other sources had access failures. Combined catalog after historical enrichment: 296 offers, 136 variants, nine retailers. Do not treat historical prices or configured adapters as verified current availability.

### Local ingestion

From the repository root, keep `.env` (create from `.env.example` if missing; set the local DB password). Use `POSTGRES_PORT=5433` if port 5432 is occupied.

```bash
bash data/ingestion/scripts/start-local.sh
SKIP_BUILD=1 bash data/ingestion/scripts/test-local.sh
bash data/ingestion/scripts/local_ingest.sh
bash data/ingestion/scripts/stop-local.sh
```

`local_ingest.sh [max_records] [seeds|category]` defaults to `500 category`. No retailer environment variables or CLI list. `config.yaml` is the only source configuration. Before live runs, confirm site terms and data-use permission; disable a source there if needed. Public HTTP responses and robots rules alone do not grant permission. Do not collect from sources that prohibit the intended use without permission.

- Existing worker images are reused and local code is mounted read-only. Run `REBUILD=1 bash data/ingestion/scripts/start-local.sh` only after dependency/image changes.
- `COLLECT_ONLY=1` skips DB writes. Manifests/reports use `.local/ingestion/`. Run `data/ingestion/scripts/verify.sql` in pgAdmin for latest-run coverage.
- Temporary worker containers and isolated test resources are removed automatically. `REMOVE_WORKER_IMAGES=1 bash data/ingestion/scripts/stop-local.sh` removes only worker images after use; future runs must rebuild them. Never delete PostgreSQL volumes to free storage.

Collection uses three browser workers, 3-second request delay, overlap-first selection (25 models/category, up to 500 offers). Respect terms, source authorization, robots and retention; stop a source on access challenges/denial. 404 skips a page. `SMARTCART_WORKERS=2` can reduce local memory pressure. Cloud uses one task, 2 vCPU, 4 GiB, 60-minute timeout. No new ingestion is needed for backend tests.

## GCP deployment and security

Project `smartcart-cs6030`, region `us-central1`, remote state `gs://smartcart-cs6030-smartcart-tf-state` (`smartcart/dev`). Do not repeat bootstrap or delete state.

- Before merging/deploying this backend, apply the additive schema migration above. The new API requires the appended view field. Keep `PUBLIC_API=false`, `ENABLE_API_DATABASE=true`, `ENABLE_RUNTIME_JOBS=true`, `ENABLE_SCHEDULE=false`, `SOURCE_MODE=scrape`, `DISCOVERY_MODE=category`, `MAX_RECORDS=500`.
- `01 · CI / Validate and Build`: full repository, backend, isolated PostgreSQL, ingestion and Terraform checks on every PR to main and every main push. Build/reuse and smoke-test all three images; publish only on main. No runtime deployment. `Full CI gate` must pass.
- `10 · CD / Release`: manual validated commit release. `20 · Ops / Infrastructure`: manual plan/apply. Both serialize live changes. Terraform owns configuration; CD owns image versions, API traffic and worker schema labels.
- Configure `AUTH_PROJECT_ID` (defaults to GCP project) and `CORS_ORIGINS` (explicit extension ID and Azure HTTPS origin); `ALLOWED_EMAILS` is obsolete. Apply Terraform. The API uses a 2-connection pool, 5s SQL timeout, 8-request instance concurrency and 30s request timeout. Keep max instances bounded. Cloud Run service is IAM-private, but its URL can be publicly routable; IAM is the invocation boundary.
- Firebase must be added to the existing GCP project; enable Anonymous sign-in and register a web app in Firebase Console. Terraform provisions API Gateway, its service account and the Cloud Run service-level invoker grant. Gateway requires Firebase JWTs for POST compare and GET health, forwards original JWT in X-Forwarded-Authorization, and allows OPTIONS preflights; Spring verifies the original token and enforces exact CORS origins. No service credentials in frontend. API Gateway platform quotas are not a per-user or global application abuse limiter; the current application limiter remains per instance.
- Before planning this infrastructure, provision the externally managed `smartcart_api_reader` login (membership of `smartcart_catalog_reader` NOLOGIN role; CONNECT database, USAGE catalog schema, SELECT on API view only; no cloudsqlsuperuser) and its `smartcart-api-db-password` secret. Verify grants independently. Terraform reads secret metadata only, grants secretAccessor only to the new `smartcart-api-ro` runtime identity and switches the API to the reader. Loader keeps writer credentials. Legacy API service account and its old secret grant are retained for rollback; retire after a verified release and rollback window. Do not recreate the database or secret.
- Existing Terraform service account needs API Gateway administration: once, as project admin, `gcloud projects add-iam-policy-binding smartcart-cs6030 --member=serviceAccount:smartcart-tf@smartcart-cs6030.iam.gserviceaccount.com --role=roles/apigateway.admin --condition=None`. Do not rerun the original bootstrap. Gateway APIs are enabled by Terraform; its beta provider is pinned to the existing Google provider release. Keep the generated provider lock file under version control when updating providers.
- Apply infrastructure from validated main, then release scope all with schema_confirmed=true and execute_ingestion=false. Terraform configuration updates can create a revision using the old image; do not open frontend access until the new release and authenticated checks pass. The public client base URL is `gateway_url`, not `api_url`. After the new release run `python3 cloud/scripts/test-gateway.py` from an authenticated local gcloud terminal. It prompts for the Firebase web API key, verifies negative and positive requests, and removes its disposable guest account. Optional `SMARTCART_TEST_ORIGIN` must match an explicitly configured CORS origin; otherwise browser preflight is not tested. Do not paste tokens or passwords into logs/chat. Check direct Cloud Run anonymous requests fail and both Gateway health and comparison succeed with a valid guest token.

## Continuous delivery

**Existing environment upgrade (once):** after applying the patch, run `bash cloud/bootstrap/delivery-iam.sh` as a GCP project administrator (from a terminal with gcloud and jq). Review its changes: it creates the registry-only publisher, grants release health/ingestion permissions, restricts federation to the three exact main workflow paths, and removes obsolete broad federation and deployer writer grants. Set GitHub repository variable `GCP_IMAGE_PUBLISH_SA=smartcart-image-ci@smartcart-cs6030.iam.gserviceaccount.com`. Keep the existing WIF provider, deployer, Terraform SA, state and `dev` environment; do not rerun original bootstrap. Do this before the first main CI run, once no old deployment is running. Old automatic CD workflows will no longer be authorized. Allow IAM propagation before triggering CI.

1. PR: require **Full CI gate**, review and merge. Restrict direct pushes to main and review workflow changes. PRs build/test without GCP authentication. Main CI reuses trusted registry images keyed by tracked component inputs (both workers share ingestion inputs), retests the actual images with an offline fixture and disposable PostgreSQL, then publishes digest references and `release.json` (30-day GitHub artifact). No `bootstrap` tag is overwritten. A failed/cancelled CI cannot be released. Dependency/base-image refreshes require a deliberate component input change; retain deployed and rollback digests in Artifact Registry.
2. First release: confirm the additive SQL from this document is already applied. Keep `PUBLIC_API=false`, database/runtime jobs enabled, and scheduler paused. In Actions → **20 · Ops / Infrastructure**, choose `plan`, inspect output, then `apply` (fresh plan, exact main CI gate). This applies cloud logging/auth/configuration, not a new application image. Configuration updates can create a revision and affect traffic if Cloud Run currently targets latest; inspect plan/revisions. Do not disable existing resources or change Terraform state.
3. Actions → **10 · CD / Release**, branch `main`, scope `all` (default), `schema_confirmed=true` for the first release or reviewed migration, `execute_ingestion=false` for the existing catalog, SHA blank for current main. `ingestion` and `api` scopes also supported; `frontend` intentionally fails until integration. An optional full SHA must be an ancestor of dispatched main with successful CI and unexpired matching manifest. Re-run full CI for current main if its artifact expires. Older release artifacts may need explicit compatibility review.
4. Workers: scheduler must be paused, Workflows and direct jobs idle. Release collector and loader as a pair; skip equal digests with matching schema labels. On partial worker update failure attempt to restore both prior images/labels. The SQL fingerprint label tracks the loader contract, not proof a DB migration has run. Review backward compatibility with the currently serving API and apply required migrations manually before marking schema confirmed. API-only release requires matching loader schema label. Do not start jobs or Workflows manually while releasing. GitHub concurrency does not lock out Console users or Scheduler; keep Scheduler paused during releases.
5. Optional `execute_ingestion=true`: run the existing workflow and wait for success before dependent API release. A failed run blocks API promotion; database writes are not rolled back by image rollback. If execution wait fails or times out, check GCP execution status before retry. No collection occurs by default.
6. API: release verifies Cloud Run rejects anonymous direct access, checks configured DB/logging profile, prepares an immutable-digest tagged revision at zero traffic, obtains a Google ID token for the base service URL and checks catalog health/full query projection. Also verifies comparison without a Firebase user token is rejected. Promote only on success; verify live health/traffic and attempt rollback on failure. Firebase-positive shopping smoke test is added during Gateway integration. Equal image/config with 100% traffic on latest ready revision is smoke-tested without redeployment. Review Actions summary; no credentials in logs.

Rollback: use recorded prior traffic map (`gcloud run services update-traffic smartcart-api --to-revisions REVISION=100 --region us-central1 --project smartcart-cs6030`) or restore prior worker digests and their recorded schema labels together while ingestion is idle. Image rollback does not undo database/schema changes. A cancelled runner may require manual recovery; do not cancel active release/apply. For config-only changes use Terraform plan/apply; a subsequent release promotes the intended API image with the updated template. Frontend validation and packaging will join the same CI gate once Diego's implementation is integrated.

## Monitoring

Cloud Run request logs and Cloud Monitoring provide requests, status, latency and instance counts. JSON application logs contain event `comparison_completed`, requestId, category, retailer, resolution, exactCount, similarCount, databaseMs, matchingMs and durationMs; rate-limit event `rate_limited`; database failure `catalog_unavailable`. No JWT, secrets, raw page, model identifier or URL in comparison summaries. X-Request-Id is returned in successful comparisons; trace field emitted when valid trace context and GOOGLE_CLOUD_PROJECT are present. Use `jsonPayload.event="comparison_completed"` in Logs Explorer. Local logs are readable text with key-value event fields. Cloud Run enables Logstash JSON via Terraform and renames top-level `level` to `severity`; verify `severity>=WARNING` and trace correlation in Logs Explorer after deployment.

Create one SmartCart Operations dashboard in the next cloud phase: Cloud Run request rate, 4xx/5xx, p50/p95 latency and instances; Cloud SQL CPU/connections/storage; Workflows/job failures, duration, collected/rejected counts and retailer coverage; log-based resolution/zero-match/rate-limit metrics. Add alerting and budget notifications; budget alerts are not a hard spending cap. Per-instance limiter is not a global abuse-control service. Do not claim production throughput until load-tested.
