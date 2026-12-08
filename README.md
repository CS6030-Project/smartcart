<div align="center">
  <img src="frontend/extension/smartcart.png" width="90" alt="SmartCart logo">
  <h1>SmartCart</h1>
  <p>Explainable cross-retailer product matching for electronics and appliances.</p>
  <p><a href="https://agreeable-field-05c374c0f.6.azurestaticapps.net/"><strong>Open SmartCart</strong></a> · <a href="https://agreeable-field-05c374c0f.6.azurestaticapps.net/#install">Install for Chrome</a> · <a href="https://agreeable-field-05c374c0f.6.azurestaticapps.net/#compare">Try a web comparison</a></p>
</div>

SmartCart identifies the same manufacturer model across retailers and explains how comparable alternatives differ. It is a graduate cloud computing project at Western Michigan University, deployed on Google Cloud and Microsoft Azure.

## Use SmartCart online

**The Chrome extension is the primary SmartCart experience.** The live release uses the deployed API and product catalog. No cloud account, API key, terminal or local setup is needed.

1. [Open the installation guide](https://agreeable-field-05c374c0f.6.azurestaticapps.net/#install) and [download the extension ZIP](https://agreeable-field-05c374c0f.6.azurestaticapps.net/downloads/smartcart-extension.zip).
2. Extract the ZIP. In desktop Chrome, open `chrome://extensions`, enable **Developer mode**, and select **Load unpacked**. Choose the extracted folder containing `manifest.json`. Pin SmartCart.
3. Open a [sample retailer product](https://www.walmart.com/ip/18196407846), click SmartCart, then **Scan**.
4. Compare exact offers and similar products, inspect feature differences and save products. Open **Dashboard** in the extension to revisit your collection.

Prefer to explore without installing? [Compare a product on the web](https://agreeable-field-05c374c0f.6.azurestaticapps.net/#compare). This is a secondary demo of the same matching engine. The first request after inactivity can take longer while the service starts; subsequent requests generally respond faster.

### What you can do

- Identify exact models using brand, manufacturer model, GTIN or known product URL.
- Compare retailer offers and see meaningful feature differences for similar products.
- Sort by recommendation or price, explore more results, and open retailer listings.
- Save and revisit comparisons in your browser.

**Categories:** televisions, refrigerators, dishwashers, washing machines and air conditioners.

**Supported retailer domains:** Walmart, Best Buy, Home Depot, Lowe's, ABT, Electronic Express, ABC Warehouse, P.C. Richard & Son, BrandsMart USA and Nebraska Furniture Mart. Catalog coverage varies by product and retailer. Prices and availability are recorded observations; confirm current terms at the retailer.

## Run locally (optional)

Use the hosted application above unless you want to run the software yourself.

**Prerequisite:** [Docker Desktop](https://www.docker.com/products/docker-desktop/) running, plus Git. No Java, Maven, Python, cloud credentials or `.env` configuration is required for this demo.

```bash
git clone https://github.com/CS6030-Project/smartcart.git
cd smartcart
bash start.sh
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) once the containers are healthy (it may take 2-3 mins total). The local website includes a separate **SmartCart (Local)** extension package. Its popup uses the local API; its saved products are available in the extension's own dashboard. The hosted extension and its bookmarks are not replaced.

The first launch builds the images and initializes PostgreSQL with a real catalog snapshot exported from Cloud SQL on December 7, 2026: **296 offers, 136 variants, 9 represented retailers**. This avoids waiting for collection, which may take 20–30 minutes or longer. The snapshot preserves observation dates and is not a live price feed. The same Spring Boot matching engine and catalog schema run locally.

To refresh the **local** catalog through the containerized ingestion pipeline, optionally run `bash start.sh --ingest`. To stop the environment, run `bash stop.sh`. The local database is retained. No cloud resources are modified by these commands.

## Architecture

```mermaid
flowchart LR
    E[Chrome extension] --> G
    subgraph AZ[Microsoft Azure]
        W[Static Web Apps]
    end
    W --> G
    F[Firebase Authentication] -. ID tokens .-> E
    F -. ID tokens .-> W
    subgraph GCP[Google Cloud]
        G[API Gateway] --> A[Private Cloud Run API]
        A --> D[(Cloud SQL PostgreSQL)]
        S[Scheduler or manual trigger] --> O[Workflows]
        O --> C[Collector job]
        C --> R[(Raw Cloud Storage)]
        O --> L[Loader job]
        R --> L --> D
        M[Cloud Monitoring] -. telemetry .-> A
        M -. telemetry .-> D
        M -. telemetry .-> O
    end
    CI[GitHub Actions / Terraform] -. delivery .-> GCP
    CI -. delivery .-> AZ
```

| Layer | Technology |
|---|---|
| Client | Chrome MV3, JavaScript, HTML, CSS |
| Web hosting | Azure Static Web Apps |
| API | Spring Boot 3.5, Java 21, Cloud Run, API Gateway |
| Catalog | PostgreSQL 16, Cloud SQL, JSONB |
| Ingestion | Python, Playwright, Cloud Run Jobs, Cloud Storage, Workflows |
| Security | Firebase Authentication, GitHub roles, IAM, Secret Manager |
| Delivery | Docker, Terraform, GitHub Actions, Artifact Registry |
| Observability | Google Cloud Monitoring and Logging |

## Technical reference

- [Architecture and operations](docs/architecture.md) — service design, data model, security, deployment and monitoring.
- [API and matching](docs/api.md) — contract, evidence, ranking and pagination.
- [Postman collection](docs/SmartCart.postman_collection.json) — local API examples; set the base URL to `http://127.0.0.1:3000` for Docker.
- [GitHub Actions](https://github.com/CS6030-Project/smartcart/actions) — validation, infrastructure and releases.
- [Team operations](https://agreeable-field-05c374c0f.6.azurestaticapps.net/ops/) — invited GitHub users only; cloud console links require separate cloud permissions.

## Future scope

Broader catalog coverage, more frequent collection, additional categories, distributed rate limiting, indexed candidate retrieval at larger scale and cross-device saved collections.

## Team

CS 6030 — Cloud Computing · Western Michigan University

| Contributor | Focus |
|---|---|
| Rishikesh Upadhyaya | Cloud infrastructure, Data Ingestion, Database & DevOps |
| Aayush Guragain | Spring Boot API and Product Matching |
| Diego Peña Sadornil | Chrome extension and Dashboard |

Shared Integration, Testing and Evaluation.
