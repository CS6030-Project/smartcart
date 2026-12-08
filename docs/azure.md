# SmartCart Azure workspace and delivery

## What is deployed

Chrome runs the installed extension locally. GCP runs the authenticated comparison API, catalog and ingestion jobs. Azure Static Web Apps serves the workspace, web comparison, technical guide and the installable Chrome ZIP. GitHub Actions builds and validates both clients; `30 · CD / Azure Website` publishes the exact main CI artifact, checks the public website and confirms anonymous access to operations is denied. There is no Chrome Web Store release and no Azure compute server or database.

The website defaults to **My SmartCart**. The extension's Dashboard button opens the website, with a Shift-click local-dashboard fallback. The exact authorized Azure origin can request only a list of saved products and removal of an identified bookmark; it cannot read arbitrary extension storage, Firebase credentials or perform general extension RPC. Connect is explicit for ordinary site visitors; the Dashboard button or existing connected session automatically opens the collection. Browser-only saves are separate, and refreshing Chrome saves on the site does not overwrite the original Chrome comparison. The web API uses its own Firebase guest identity. Do not expose privileged data or deployment credentials to this website.

## 1. Bootstrap the Free Azure resource (one time)

Use Azure Portal > Cloud Shell (Bash). Select the subscription with your student credits; don't use an unrelated subscription. Choose persistent Cloud Shell storage, or use your local terminal with Azure CLI and Terraform. Terraform state contains sensitive resource attributes: keep it private, backed up and out of Git. This small project deliberately uses local state in a persistent operator environment, separate from GCP's remote state; do not apply the same configuration from two locations. If Cloud Shell is ephemeral, stop and enable persistence or use a permanent local machine.

After the Azure feature branch is pushed (before merging), clone that branch into your persistent Cloud Shell workspace:

```bash
cd "$HOME"
git clone --branch feature/azure-dashboard https://github.com/CS6030-Project/smartcart.git smartcart-azure
cd smartcart-azure
az account list -o table
az account show --query '{name:name,id:id,state:state}' -o table
# If necessary: az account set --subscription '<your chosen subscription ID>'
export TF_VAR_subscription_id="$(az account show --query id -o tsv)"
az provider register --namespace Microsoft.Web --wait
terraform version
terraform -chdir=cloud/terraform/azure init
terraform -chdir=cloud/terraform/azure fmt -check
terraform -chdir=cloud/terraform/azure validate
terraform -chdir=cloud/terraform/azure plan -out=azure.tfplan
# Review: new resource group + Free Static Web App only, no deletes.
terraform -chdir=cloud/terraform/azure apply azure.tfplan
terraform -chdir=cloud/terraform/azure output -raw dashboard_origin; echo
```

If an existing `smartcart-rg` or `smartcart-dashboard` exists, stop and inspect/import rather than create a duplicate or delete it. Region defaults to East US 2; if unavailable, use a supported region with `TF_VAR_location`. The Free SKU should not consume hosting credits for normal project use within its quotas; persistent Cloud Shell storage may incur a small charge. No Standard tier, container, custom domain, Functions or extra database. Save a private backup of `cloud/terraform/azure/terraform.tfstate` and the generated provider lock file. Copy the lock file to the feature branch if feasible; never copy state or plans into Git.

## 2. Configure GitHub

Repository Settings > Secrets and variables > Actions:

- Repository variable `AZURE_DASHBOARD_ORIGIN`: exactly Terraform output, `https://...azurestaticapps.net`, no trailing slash.
- Repository variable `FIREBASE_WEB_API_KEY`: existing public Firebase web key. Keep unchanged.
- Repository variable `CORS_ORIGINS` (or existing `dev` environment variable if that's where configured): preserve all existing exact origins and append the new Azure origin separated by a comma. Do not use wildcard. The existing extension origin is `chrome-extension://fiepfecbadhpnfoghbmhohmfbhondbae`.
- Secret `AZURE_STATIC_WEB_APPS_API_TOKEN` in the `dev` environment or repository: Azure Portal > smartcart-dashboard > Manage deployment token. Copy directly into GitHub's secret field. Do not paste it into a chat or commit. If using CLI, use `az staticwebapp secrets list -n smartcart-dashboard -g smartcart-rg --query properties.apiKey -o tsv` only in a private shell; the output is secret.

The patch makes main CI fail fast if Azure origin or Firebase public key is missing. PR builds deliberately lack production config; production package includes both, plus the existing extension public manifest key. A real browser guest can use the Firebase key; the key is not a privileged Google Cloud credential.

## 3. Local preview and tests (no local gcloud required)

```bash
(cd frontend/extension && npm test)
bash run-tests.sh
python3 cloud/scripts/package-extension.py .local/azure-preview-extension.zip
mkdir -p .local
preview=$(mktemp -d "$PWD/.local/site-preview.XXXXXX")
python3 cloud/scripts/package-dashboard.py .local/azure-preview-extension.zip "$preview"
cp -R frontend/dashboard/tests "$preview/tests"
cp frontend/dashboard/package.json "$preview/package.json"
SMARTCART_SITE="$preview" node --test "$preview"/tests/*.test.js
python3 -m http.server 8090 --bind 127.0.0.1 --directory "$preview"
```

Open http://127.0.0.1:8090. This preview is intentionally unconfigured and does not demonstrate live authentication, CORS or Azure route authorization. Do not widen GCP CORS to allow this preview. Azure admin route protection requires deployed Static Web Apps; the local ops page checks for an actual Azure role and refuses otherwise. To inspect layout, use the preview; test live features on the deployed HTTPS origin.

## 4. Release ordering

1. Complete local checks, push feature branch, review PR CI. Provision Azure and set GitHub variables/secret before merging (main CI requires them).
2. Merge after full PR CI. Confirm full main CI succeeds. If a run failed due to missing configuration, correct vars and run `01 · CI` on main.
3. In `20 · Ops / Infrastructure`, main branch, run `plan`. Review that the intended GCP change is CORS; no destructive changes. Run `apply` only after review. Keep Cloud Run IAM-private. If traffic still points at the previous revision, run `10 · CD / Release` with scope `api`, execute_ingestion false, blank SHA; acknowledge schema confirmation only for the already-reviewed existing schema. No ingestion or schema change is required by this site. Verify both origins with the existing `cloud/scripts/test-gateway.py` from GCP Cloud Shell, or curl preflights, using the exact Azure URL and Chrome origin. Verify both authenticated comparison calls. Don't blindly retry CD failures.
4. Run `30 · CD / Azure Website` on main. It downloads the dashboard and extension from the same successful exact-main CI run, verifies byte equality and metadata, uploads prebuilt files using the site-specific deployment token, then checks the deployed index, metadata, matching download ZIP and anonymous admin denial. This pipeline is the actual Azure deployment; GCP does not deploy the dashboard. For a separate GitHub artifact, `10 · CD / Release` scope `frontend` remains supported but is not required to host the ZIP in Azure.
5. Open the Azure URL in a clean Chrome profile. Click Get extension, download and extract ZIP, Load unpacked. Confirm extension ID `fiepfecbadhpnfoghbmhohmfbhondbae` and version 1.2.0; when upgrading your existing profile, extract over the installed folder and Reload rather than uninstalling. Check Walmart sample scan, compare, bookmark, Dashboard button and both web + extension saves. Test web comparison without installing in a different profile, and sorting, pagination, refresh, removal and links. Check no login/API key needed for public functions. Keep the website and ZIP URL in the report.

## 5. Restricted operations

Azure Static Web Apps built-in GitHub authentication and route rules enforce `smartcart-admin` on `/ops` and `/ops/*`. In Azure Portal > Static Web App > Role management > Invite, select GitHub, enter the exact teammate GitHub username, role `smartcart-admin`, select the generated domain and send the invitation privately. Accept it using the invited account. Repeat for each admin. Ordinary authenticated users without that custom role must remain denied. Do not grant a blanket authenticated role. The page checks `/.auth/me` too, but actual protection is the Azure route rule. The dashboard links to authorized cloud consoles and runs a real authenticated catalog health check, reporting measured request round-trip time. It does not proxy privileged GCP metrics or allow infra mutations. GCP IAM is still required independently.

## 6. GCP Monitoring

The included `cloud/monitoring/dashboard.json` defines four real metrics (request rate, 5xx rate, p95 latency by revision/series, and Cloud SQL CPU). Use Google Cloud Shell as a user authorized to manage monitoring dashboards. First check for an existing dashboard:

```bash
gcloud monitoring dashboards list --project=smartcart-cs6030 --filter='displayName="SmartCart Operations"'
```

If none exists, from a clone of updated main:

```bash
gcloud monitoring dashboards create --project=smartcart-cs6030 --config-from-file=cloud/monitoring/dashboard.json --validate-only
gcloud monitoring dashboards create --project=smartcart-cs6030 --config-from-file=cloud/monitoring/dashboard.json
```

If one already exists, inspect and update the intended dashboard rather than creating a duplicate. Charts are based on real monitoring time series; empty charts can mean no traffic in the selected window, not that all systems are healthy. Monitoring is a separate operator action, not a new backend deployment. No privileged telemetry is exposed on the public website.

## Sources and limitations

- [Azure Static Web Apps configuration and roles](https://learn.microsoft.com/en-us/azure/static-web-apps/configuration)
- [Azure deployment configuration](https://learn.microsoft.com/en-us/azure/static-web-apps/build-configuration)
- [Terraform Azure Static Web App](https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/static_web_app)
- [API contract and matching logic](api.md)

The application describes the real ingestion architecture and uses actual API responses. It does not assert that every catalog listing was collected automatically, that all prices are live, or that every supported domain/product is currently available. Document actual catalog provenance and limitations accurately in the academic report. No production Azure subscription, roles, live CORS or actual Azure deploy can be verified until the operator executes these steps.
