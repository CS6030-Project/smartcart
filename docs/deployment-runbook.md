# GCP deployment

Project `smartcart-cs6030`, region `us-central1`. Existing remote state: `gs://smartcart-cs6030-smartcart-tf-state` (prefix `smartcart/dev`). Do not repeat bootstrap on the existing project or delete state.

1. Merge reviewed code into `main`. `10 · CD / Ingestion workers` tests, publishes images and updates Cloud Run Jobs.
2. Set GitHub Actions variables `MAX_RECORDS=500`, `DISCOVERY_MODE=category`, `SOURCE_MODE=scrape`, `ENABLE_RUNTIME_JOBS=true`, `ENABLE_SCHEDULE=false`. Preserve existing API, IAM and database settings. No retailer-list variables are needed; source configuration is in `data/ingestion/config.yaml`.
3. Run `20 · Ops / Terraform apply` from `main` to update job settings (collector: 1 CPU, 2 GiB, one-hour timeout). Review before applying; changes can incur charges.
4. After confirming permitted source access, execute `smartcart-ingestion` in Cloud Workflows. Inspect both job logs, manifest, and `catalog.ingestion_runs`; use `data/ingestion/scripts/verify.sql` to check coverage.
5. Enable Scheduler only after successful manual runs. Failed collection does not remove existing rows. Review stale offers before display.

Secrets remain in Secret Manager. Cloud SQL and other resources can incur charges even between runs. See [CI/CD](ci-cd.md) and [ingestion](../data/ingestion/README.md).
