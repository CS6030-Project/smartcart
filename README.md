# SmartCart

Chrome extension for explainable product comparison across retailers.

Playwright collector → Cloud Storage → PostgreSQL loader → Spring Boot API → Chrome extension. GCP infrastructure uses Terraform; GitHub Actions runs tests and deploys images. Azure companion portal is a separate workstream.

## Local ingestion

Start Docker and keep your existing `.env` and PostgreSQL volume.

```bash
bash data/ingestion/scripts/start-local.sh
SKIP_BUILD=1 bash data/ingestion/scripts/test-local.sh
bash data/ingestion/scripts/local_ingest.sh
```

All ten adapters are configured by default. Run live collection only where the intended access and data use are permitted; source denials are logged without affecting other sources. See [ingestion](data/ingestion/README.md), [data contract](docs/data-contract.md), [cloud deployment](docs/deployment-runbook.md) and [API](docs/api.md).
