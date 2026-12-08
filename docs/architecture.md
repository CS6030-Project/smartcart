# SmartCart architecture

[Product and installation](../README.md) · [API and matching](api.md) · [Live application](https://agreeable-field-05c374c0f.6.azurestaticapps.net/)

## System design

SmartCart separates the browser experience, matching service and catalog ingestion. User requests query stored product observations; they do not trigger retailer crawling. The application spans Azure and Google Cloud, with a shared API and catalog.

```mermaid
flowchart TB
    subgraph Client[Browser]
        P[Retailer product page] -->|Scan on demand| E[Chrome extension]
        E -->|Saved comparisons| B[Browser storage]
        W[Azure-hosted workspace] -->|Explicit connection| E
    end
    F[Firebase Authentication] -->|Signed guest ID token| E
    F -->|Signed guest ID token| W
    E -->|HTTPS + JWT| G[Google Cloud API Gateway]
    W -->|HTTPS + JWT| G
    G -->|IAM invocation + original JWT| A[Private Cloud Run / Spring Boot]
    A -->|Read-only SQL| D[(Cloud SQL PostgreSQL)]
    A -->|Exact offers and explained alternatives| G
    O[Cloud Workflows] --> C[Collector job]
    C --> R[(Raw Cloud Storage)]
    O --> L[Loader job]
    R --> L -->|Validated upserts| D
```

### User journey

1. The user installs the packaged Chrome extension and opens a supported product page.
2. **Scan** reads available structured data and labelled specifications from the active page. Brand, model, URL and other known identifiers are sent to the API; continuous browsing is not collected.
3. Firebase issues a guest ID token. API Gateway validates the token and invokes the IAM-private Cloud Run service. The backend independently validates the original JWT.
4. The service resolves canonical identity, reads the relevant catalog category and returns exact offers plus comparable alternatives. The response explains shared, different and unconfirmed attributes.
5. The user sorts, explores additional pages, visits retailer links or saves a comparison. The Azure workspace can display extension saves after an explicit connection. The web comparison tab offers the same engine without installing the extension.

### Cloud service choices

| Service | Responsibility and rationale |
|---|---|
| Azure Static Web Apps | Hosts HTML, CSS, JavaScript and the release ZIP. Built-in GitHub identity and role-based access protect Operations. No always-on web server. |
| API Gateway | Authenticated, stable client entry point; separates public clients from Cloud Run IAM. |
| Cloud Run service | Containerized Java API, automatic scaling and revisions without cluster management. Configured to scale to zero; initial requests may experience startup delay. |
| Cloud SQL for PostgreSQL | Durable relational catalog with transactional loading, unique identities and flexible JSONB attributes. |
| Cloud Run Jobs | Independently containerized collector and loader; batch workloads need not run continuously. |
| Workflows / Scheduler | Sequential batch orchestration; the scheduler is configurable and manual execution is supported. |
| Cloud Storage | Raw observations and run manifests, with lifecycle retention. |
| Artifact Registry | Versioned container images and immutable digest references. |
| Secret Manager / IAM | Database secrets, scoped service accounts and controlled invocation. |
| Cloud Monitoring / Logging | Native metrics, request logs and ingestion diagnostics. |

## Data and ingestion

```mermaid
flowchart LR
    T[Scheduled or manual trigger] --> W[Workflows]
    W --> C[Python collector / Playwright]
    C -->|Retailer adapters| S[Structured observations]
    S --> R[(Cloud Storage: raw objects + manifest)]
    W --> L[Python loader]
    R -->|Exact manifest| L
    L --> V[Validate / normalize / reconcile]
    V --> D[(PostgreSQL catalog)]
    D --> A[Read-only comparison API]
```

Collector adapters cover ten configured retailer domains across five categories. The collector records observations and source provenance; the loader verifies manifest contents, normalizes identities and specifications, and uses transactional upserts. A repeated load is idempotent. Collection coverage depends on accessible retailer data. Raw records and observation dates are not represented as current offers indefinitely.

```mermaid
erDiagram
    PRODUCT_VARIANTS ||--o{ RETAILER_LISTINGS : identifies
    INGESTION_RUNS ||--o{ RETAILER_LISTINGS : last_observed_in
    PRODUCT_VARIANTS {
        bigint id PK
        text brand_key
        text model_key
        text category
        jsonb verified_specifications
        jsonb specification_evidence
    }
    RETAILER_LISTINGS {
        bigint id PK
        bigint variant_id FK
        text retailer
        text source_url UK
        numeric price_usd
        jsonb specifications
        timestamptz collected_at
        text last_run_id FK
    }
    INGESTION_RUNS {
        text run_id PK
        text manifest_uri
        timestamptz collected_at
        timestamptz finished_at
        jsonb diagnostics
    }
```

`catalog.api_product_offers` is the read-only projection used by the API. `catalog.fresh_retailer_offers` selects observations from the previous 48 hours. The canonical key is normalized brand, manufacturer model and category; the unique listing URL prevents duplicate observations of the same listing.

**Why PostgreSQL?** A relational model enforces the many-to-one relationship between retailer listings and product variants, supports transactions and referential integrity, and allows indexed lookup. JSONB accommodates different category-specific specifications without a separate schema for every appliance type. The matching service combines canonical identity, evidence and comparable attributes rather than price alone.

The local Docker snapshot contains the API-visible catalog from December 7, 2026 (296 offers, 136 variants, 9 represented retailers). Original timestamps, IDs and provenance are retained. Raw object references in the local copy point to the snapshot, not the production bucket; full raw objects and original run diagnostics are not bundled.

## Matching

Exact matches share a canonical variant identity. Similar products are different variants in the same category that satisfy essential evidence and compatibility rules. Weighted similarity and evidence coverage determine relevance; eligible price information may refine ranking. Missing values remain unknown. See [API and matching](api.md) for thresholds, formulas, response types and pagination.

## Security and privacy

| Boundary | Protection |
|---|---|
| Browser → Gateway | HTTPS, Firebase guest ID token, explicit allowed origins |
| Gateway → API | Scoped IAM service account and independent JWT validation |
| API → database | Cloud SQL connector, Secret Manager and SELECT-only database identity |
| API input | Parameterized SQL, request validation, 32 KiB request cap, bounded per-instance rate limiter |
| Browser storage | Scoped extension permissions, user-initiated scan, local bookmarks and narrow website bridge |
| Team operations | Azure Static Web Apps `smartcart-admin` role via invitation and GitHub sign-in |
| Delivery | Workload Identity Federation for GCP, scoped deployment identities, Azure deployment token in GitHub Secrets |

The Operations page exposes health checks and links, not administrative mutation endpoints or privileged telemetry. Azure resource Reader access and Google Cloud IAM access are separate from the website role. The local demo uses a loopback-only API profile and an isolated database; its public-facing port is bound to the host loopback interface. Production authentication is unchanged.

## Delivery and infrastructure

Terraform definitions live in `cloud/terraform/dev` (GCP) and `cloud/terraform/azure` (Azure). GCP uses remote state in Cloud Storage and separate deployment identities; Azure uses a restricted administrator-managed state backup. The bootstrap scripts prepare cloud identity/state prerequisites, not the end-user installation.

```mermaid
flowchart LR
    PR[Pull request] --> CI[01 CI - validate and build]
    CI --> REV[Review and merge]
    REV --> MAIN[Main CI]
    MAIN --> I[Verified images and release manifest]
    MAIN --> Z[Exact web + extension artifacts]
    I --> CD[02 CD - GCP application]
    CD --> C[Candidate revision]
    C --> H[Authenticated smoke tests]
    H --> P[Traffic promotion / rollback]
    I --> TF[03 Infrastructure - plan/apply]
    Z --> AZ[04 CD - Azure website]
    AZ --> V[Verify site, ZIP and protected routes]
```

| GitHub Actions workflow | Purpose |
|---|---|
| 01 - CI: Validate and build | Pull request/main tests, contract checks, image smoke tests, local Docker smoke test and artifacts. Main publishes immutable image digests. |
| 02 - CD: GCP application | Deploy selected components from validated main; prepare, test and promote API revisions. Ingestion execution is opt-in. |
| 03 - Infrastructure: GCP plan/apply | Preview or apply Terraform for GCP. Apply requires validated main and idle ingestion. |
| 04 - CD: Azure website | Deploy the exact tested web artifact and matching Chrome ZIP, then verify public access and anonymous Operations denial. |

Normal frontend-only releases need only successful main CI and workflow 04. Backend releases use workflow 02 with `api` scope. Infrastructure changes use workflow 03 (`plan`, then `apply` after review). Do not enable ingestion or apply infrastructure for a documentation/UI-only change. The schema confirmation flag is for an explicitly reviewed schema change when releasing workers; never treat it as a migration command.

For maintainers, `cloud/scripts/deploy-monitoring.sh` validates and upserts the three monitoring definitions. The internal `cloud/bootstrap` and `cloud/scripts` tools manage cloud identity, database initialization, image packaging, releases and smoke tests. Keep deployment credentials and Terraform state out of Git. Azure administrative invitations are managed through Entra guest invitations and resource-scoped Reader assignments; website Operations invitations use Static Web Apps users/roles.

## Observability

Three dashboards are deployed in `smartcart-cs6030`, using native metrics and log panels. The deployment validated 26 metric descriptors, 6 monitored resource descriptors and 43 query configurations. Three queries had no matching series in the seven-day validation window; missing series are not proof of zero errors.

| Dashboard | Main signals |
|---|---|
| [01 · Service Overview](https://console.cloud.google.com/monitoring/dashboards/builder/1325ec57-c561-40e2-a42e-f9358d03af33?project=smartcart-cs6030) | Gateway response classes and request rate; Cloud Run latency, revisions and errors |
| [02 · Infrastructure & Database](https://console.cloud.google.com/monitoring/dashboards/builder/2efe3a35-d760-4191-88a5-a4577de10864?project=smartcart-cs6030) | Container instances, CPU, memory, concurrency, startup and billable time; SQL utilization, connections and I/O |
| [03 · Data Pipeline](https://console.cloud.google.com/monitoring/dashboards/builder/93fbf571-c562-4b47-a169-b8761ca7d4d1?project=smartcart-cs6030) | Workflow and job executions, raw storage, resource use and ingestion logs |

Cloud Run p50/p95 measure backend request latency, not browser end-to-end latency. The Operations health check reports the actual authenticated browser round trip, including authentication when needed. All console links require appropriate IAM permissions.

## Local topology and testing

```mermaid
flowchart LR
    U[Browser / local Chrome extension] -->|127.0.0.1:3000| N[Nginx static site + API proxy]
    N -->|Shared network namespace, loopback:8080| A[Spring Boot local-test]
    A --> D[(PostgreSQL 16 + snapshot)]
    C[Optional collector] --> R[(Local raw volume)] --> L[Optional loader] --> D
```

`start.sh` starts the isolated Compose project, applies the schema on first initialization and verifies catalog health. `stop.sh` stops containers and retains the volume. The optional `--ingest` runs collector, dry-run validation and loader against only local storage and PostgreSQL. The production Compose-independent cloud images and Terraform are unchanged.

CI covers ingestion fixtures, SQL replay, API contracts, Java integration tests, frontend/bridge security, Terraform validation and container smoke tests. The local demo smoke test checks the snapshot counts, API responses, local package identity and loopback security before the release gate. The live Azure verification checks the exact ZIP bytes and access controls; browser acceptance testing still matters for retailer extraction and bookmark sync.

## Future scope

Expand collection coverage and freshness, introduce indexed candidate retrieval for larger catalogs, measure scaling under representative loads, and consider cross-device collections and distributed abuse controls. These are independent enhancements to the existing architecture.
