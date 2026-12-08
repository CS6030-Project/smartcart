# SmartCart observability

Project: `smartcart-cs6030` · Region: `us-central1`

The three custom Google Cloud Monitoring dashboards use native telemetry from the deployed gateway, Cloud Run API and jobs, Cloud SQL, Workflows and raw storage bucket. They do not expose privileged telemetry on the public Azure website. Cloud Console access is controlled independently by GCP IAM.

| Dashboard | Metric widgets | Log panels | Suggested window |
|---|---:|---:|---|
| 01 · Service Overview | 11 | 2 | 1 hour for deployment; 24 hours for report |
| 02 · Infrastructure & Database | 12 | 0 | 24 hours |
| 03 · Data Pipeline | 12 | 1 | 7 days or known ingestion window |

## Deploy / update

From a directory containing the `cloud` folder, in authenticated GCP Cloud Shell:

```bash
bash cloud/scripts/deploy-monitoring.sh
```

The script explicitly targets the SmartCart project regardless of the active gcloud project. It requires Python 3, gcloud, permission to describe the existing resources, read Monitoring descriptors/time series, and create/update custom dashboards. Monitoring API must already be enabled. It does not grant IAM roles, enable services, invoke ingestion, deploy applications, create metric descriptors, create alert policies or delete resources. It validates each metric/resource descriptor and label, probes each query for the previous seven days, then validates all three dashboard requests using the API's `validateOnly` flag before saving any. A missing series is reported, not replaced by zero. API or permission errors stop the script. The three writes are not an atomic transaction; rerun if a partial write occurs.

Updates match exact dashboard names; the previous `SmartCart Operations` dashboard, if it exists and the new Overview does not, is upgraded in place. Duplicate matching names are refused. Existing dashboard definitions are backed up privately in `~/.smartcart-monitoring/` before mutation; the saved definitions and console URLs are reported. Avoid concurrent runs. The legacy `dashboard.json` from earlier repository versions is not used by this deployment script; retain it until the documentation cleanup or remove it through a reviewed commit after adoption.

Optional read-only checks:

```bash
bash cloud/scripts/deploy-monitoring.sh --local-check
bash cloud/scripts/deploy-monitoring.sh --check-only
```

## How to interpret charts

- Traffic includes all observed HTTP requests, including health checks and CORS preflights, not unique customers. The 2xx ratio is not a measured availability SLA. No denominator means no ratio; no samples must not be interpreted as zero errors.
- Cloud Run latency percentiles use aligned native distributions and percentile cross-series reduction. They are estimated from histogram data, not browser end-to-end response times. API Gateway request counts are native; gateway request log latency can be inspected, but no gateway latency metric or log-based metric is assumed.
- Rate charts are per second. Sum charts display counts or seconds per alignment interval (minimum shown by chart configuration; the console may widen intervals for long time windows). Instance time is billable duration, not actual monetary cost. Instance state and concurrency samples are not a direct billing calculation.
- Cloud SQL CPU, memory and disk measure the instance, whereas connection count filters the `smartcart` database. Job execution status measures orchestration/execution, not valid listing count. Job billable time is not wall-clock duration. Raw storage gauges are sampled daily and may be delayed.
- Report evidence: exercise the live website normally, choose the suggested ranges, capture each dashboard with timestamp and project visible, and describe observed metrics. Use actual catalog statistics separately for coverage, provenance and freshness. Do not generate artificial traffic or rerun collection just to populate screenshots.
- There is no Azure uptime, browser performance, custom metric instrumentation, or cost monitor in these GCP dashboards. Azure hosting and admin authentication are managed separately.

## References

- [Cloud Monitoring dashboard API](https://cloud.google.com/monitoring/dashboards/api-dashboard)
- [Metric types: API Gateway](https://cloud.google.com/monitoring/api/metrics_gcp_a_b)
- [Metric types: Cloud Run and Cloud Storage](https://cloud.google.com/monitoring/api/metrics_gcp_p_z)
- [Cloud SQL PostgreSQL metrics](https://cloud.google.com/sql/docs/postgres/admin-api/metrics)
- [Workflows monitoring](https://cloud.google.com/workflows/docs/monitor)
- [Distribution metrics](https://cloud.google.com/monitoring/api/v3/distribution-metrics)
