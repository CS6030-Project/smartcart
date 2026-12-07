# GCP Terraform

Terraform manages Cloud SQL, GCS, Artifact Registry, IAM, Cloud Run, API Gateway, Workflows and Scheduler. CI/CD owns image releases. Remote state and WIF are bootstrapped once; do not recreate them or apply concurrently against shared state.

Use `20 · Ops / Infrastructure` (Plan then Apply) from reviewed main. `10 · CD / Release` controls images and API traffic. Both use a shared live-mutation concurrency group. Database secrets stay in Secret Manager. See [deployment](../../../docs/operations.md) for variables and verification.
