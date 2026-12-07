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

The GCP comparison API and catalog are deployed behind an authenticated Gateway. Full CI prepares validated images and client artifacts; GCP CD promotes reviewed API candidates. The Azure companion workspace supports saved products, standalone comparison, a detailed technical guide, installation and role-protected operations. Azure CD deploys the validated static artifact, dependency-free App Service host and exact installable extension ZIP. Team operations uses server-side GitHub OAuth authorization. See [Azure setup and verification](docs/azure.md). The deployment hostname and credentials are configured outside Git. No production credentials in repository.

Team: Rishikesh — ingestion, cloud/DevOps; Aayush — backend; Diego — extension/dashboard. Shared integration, testing and report.
