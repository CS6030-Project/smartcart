# SmartCart

Chrome extension for exact cross-retailer product matching and explainable similar-product recommendations. Five categories, ten configured retailer adapters. Spring Boot 3.5/Java 21, PostgreSQL 16 + JSONB, Python/Playwright, GCP and Azure.

```mermaid
flowchart LR
  EXT[Chrome extension] --> GW[API Gateway + guest JWT]
  AZ[Azure companion site] --> GW
  GW --> API[Private Cloud Run API]
  API --> DB[(Cloud SQL)]
  WF[Workflows] --> COL[Collector job]
  COL --> GCS[Raw GCS + manifest]
  WF --> LOAD[Loader job]
  GCS --> LOAD --> DB
  GH[GitHub Actions / Terraform] -.-> API
  GH -.-> COL
  GH -.-> LOAD
```

## Structure

- `backend/smartcart-api`: controller, service, repository, model, dto, config, exception and tests.
- `frontend`: extension and companion dashboard.
- `data/ingestion`: collector, loader, common, SQL, scripts and tests.
- `cloud`: Terraform, Docker and Workflows. `.github/workflows`: CI/CD.

## Quick start

Chrome extension: see [setup, tests and release](frontend/extension/README.md).

```bash
mvn -B -f backend/smartcart-api/pom.xml test
bash run-tests.sh
```

[Operations: migration, Cloud SQL local testing, ingestion, deployment, monitoring](docs/operations.md) · [API and matching](docs/api.md) · [Postman](docs/SmartCart.postman_collection.json).

Ingestion and refined API validated locally against Cloud SQL. Full CI prepares release artifacts; manual CD promotes validated versions in the single live environment. Guest authentication and Gateway infrastructure are configured in Terraform; live verification, Azure and monitoring are required before public deployment. No production credentials in repository.

Team: Rishikesh — ingestion, cloud/DevOps; Aayush — backend; Diego — extension/dashboard. Shared integration, testing and report.
