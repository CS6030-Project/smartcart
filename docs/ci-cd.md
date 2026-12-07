# CI/CD

- Pull requests run relevant repository, ingestion, backend and Terraform checks.
- Reviewed `main` changes trigger worker or backend image builds and release commit-tagged images to Artifact Registry / Cloud Run.
- `20 · Ops / Terraform apply` is a manual infrastructure operation; Terraform owns job configuration and ignores image drift. GitHub OIDC/WIF provides short-lived identities. Keep existing environment protection and shared GCS state.
- Review workflow logs, deployed image SHA and job settings. Offline tests do not prove retailer availability.

See [deployment](deployment-runbook.md) for runtime variables and manual ingestion verification.
