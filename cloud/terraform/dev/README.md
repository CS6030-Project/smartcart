# GCP Terraform

Terraform manages Cloud SQL, GCS, Artifact Registry, IAM, Cloud Run, Workflows and Scheduler. CI/CD owns image releases. Remote state and WIF are bootstrapped once; do not recreate them or apply concurrently against shared state.

Use the reviewed GitHub Actions Terraform workflow for changes. Database secrets stay in Secret Manager. See [deployment](../../../docs/deployment-runbook.md) for variables and verification.
