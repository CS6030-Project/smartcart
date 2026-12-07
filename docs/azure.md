# SmartCart on Azure App Service

Azure for Students policy blocked every Static Web Apps region. We use Linux App Service F1 in a permitted region instead: one resource group, one shared Free plan and one web app. The exact same public website and downloadable extension are built by CI. A dependency-free Node.js process serves only known files and protects `/ops` using GitHub OAuth, a numeric GitHub user-ID allowlist, signed two-hour Secure/HttpOnly cookies and OAuth state + PKCE. It does not proxy the comparison API, keep GitHub access tokens, or store GCP credentials. Public comparisons still use Firebase guest authentication directly with the existing GCP Gateway. No new database, VM, registry or paid tier. F1 has shared CPU quotas, cold starts and no SLA.

## 1. Provision from persistent Azure Cloud Shell

Keep the existing `smartcart-terraform-rg` file share. Confirm `df -h ~/clouddrive` has space (the share quota was raised to 10 GiB). If needed reconnect. Clone or update the feature branch before merging. Do not place state, plans or credentials in Git; make a private backup of Terraform state. Azure state is local in this persistent operator workspace, not the GCP remote backend. Never apply this configuration from multiple state locations.

```bash
az account set --subscription 'Azure for Students'
cd ~/clouddrive
# If not already cloned:
git clone --branch feature/azure-dashboard https://github.com/CS6030-Project/smartcart.git smartcart-azure
cd smartcart-azure
git pull --ff-only
export TF_VAR_subscription_id="$(az account show --query id -o tsv)"
export TF_VAR_location='North Central US'
az provider register --namespace Microsoft.Web --wait
terraform -chdir=cloud/terraform/azure init
terraform -chdir=cloud/terraform/azure fmt -check
terraform -chdir=cloud/terraform/azure validate
terraform -chdir=cloud/terraform/azure plan -out=azure.tfplan
# Review 3 adds, no deletes or changes, sku F1 only. Stop if conflicting existing resources or quota errors.
terraform -chdir=cloud/terraform/azure apply azure.tfplan
APP=$(terraform -chdir=cloud/terraform/azure output -raw app_name)
ORIGIN=$(terraform -chdir=cloud/terraform/azure output -raw dashboard_origin)
echo "$APP $ORIGIN"
```

If the name is already taken, choose a unique `TF_VAR_app_name` and replan before apply. If F1 has no quota in North Central US, inspect the error and try another subscription-allowed F1 region only if no incompatible resources have been created; do not upgrade to a paid SKU automatically. Save the exact app name, region and state. Runtime app settings are deliberately operator-managed outside Terraform (`ignore_changes = [app_settings]`); never write OAuth secrets into `.tfvars` or Git.

## 2. Configure team GitHub OAuth

On your own GitHub account: Settings > Developer settings > OAuth Apps > New OAuth App (https://github.com/settings/developers). Name `SmartCart Operations`, homepage exact `$ORIGIN`, authorization callback URL exact `$ORIGIN/team-auth/callback/github`. Generate a client secret. No repository or organization scopes are needed; the server checks the public numeric user ID from GitHub's `/user` endpoint. Determine team IDs from exact usernames, e.g. `curl -fsS https://api.github.com/users/YOUR_USERNAME | jq -r .id` (repeat for each authorized teammate). Verify usernames carefully. Use comma-separated numeric IDs. Do not paste secrets into chat or source control.

```bash
# APP and ORIGIN from Terraform output above
read -rp 'GitHub OAuth client ID: ' OAUTH_ID
read -rsp 'GitHub OAuth client secret: ' OAUTH_SECRET; echo
read -rp 'Comma-separated team GitHub numeric user IDs: ' ADMIN_IDS
SESSION_SECRET=$(openssl rand -hex 32)
az webapp config appsettings set -g smartcart-rg -n "$APP" --settings \
  "SMARTCART_ORIGIN=$ORIGIN" "SMARTCART_GITHUB_CLIENT_ID=$OAUTH_ID" \
  "SMARTCART_GITHUB_CLIENT_SECRET=$OAUTH_SECRET" "SMARTCART_ADMIN_IDS=$ADMIN_IDS" \
  "SMARTCART_SESSION_SECRET=$SESSION_SECRET" -o none
unset OAUTH_ID OAUTH_SECRET SESSION_SECRET ADMIN_IDS
```

A missing OAuth setting denies admin access but leaves the public site usable. Updating the allowlist takes effect after App Service reloads; rotating the session secret invalidates all sessions. Admin logout clears the browser cookie; signed sessions expire after two hours. The server does not retain GitHub tokens or implement central session revocation. Use a private shell, never enable shell tracing. These app settings are accessible to authorized Azure operators; they are not public browser configuration.

## 3. GitHub Actions configuration

Repository Settings > Secrets and variables > Actions:

- Repository variable `AZURE_DASHBOARD_ORIGIN`: exact `$ORIGIN`, no trailing slash. App Service `.azurewebsites.net` hostname only.
- Repository variable `AZURE_APP_NAME`: exact `$APP`.
- Repository variable `FIREBASE_WEB_API_KEY`: keep existing public Firebase web key.
- Existing `CORS_ORIGINS`: append exact `$ORIGIN` to existing origins including `chrome-extension://fiepfecbadhpnfoghbmhohmfbhondbae`; preserve all existing values. Keep `PUBLIC_API=false`.
- Secret `AZURE_WEBAPP_PUBLISH_PROFILE` (repository or `dev` environment): Azure Portal > App Service > Download publish profile. Paste the entire XML directly into the secret. App Service uses app-scoped SCM publishing credentials for this short academic project; Terraform enables SCM basic auth but disables FTP. Do not paste the profile into chat. Rotate/revoke publishing credentials after evaluation. An Entra federated deployment identity is preferable for a long-lived production service, but not required for this minimal release.

## 4. Release order

1. Local regression tests, PR CI, provision app and configure vars/secret and OAuth settings before merge. Main CI requires the Azure origin and Firebase key.
2. Merge PR #17 after full PR CI, wait for successful full main CI.
3. Run `20 · Ops / Infrastructure` plan, review CORS-only changes, then apply; keep Cloud Run IAM-private. If traffic remains on an old revision, run `10 · CD / Release` scope `api`, execute_ingestion false. No schema/ingestion change is required. Verify both origins using `cloud/scripts/test-gateway.py` from GCP Cloud Shell.
4. Run `30 · CD / Azure Website` on main. It selects exact successful main CI artifacts, verifies matching extension ZIP and configuration, deploys prebuilt site plus Node host via App Service, checks public release/ZIP and verifies anonymous admin denial and server-source denial. No SWA deployment token. No separate frontend CD required for hosting the ZIP.
5. Verify public website in a clean Chrome profile. Get extension > unzip > chrome://extensions > Load unpacked, stable ID `fiepfecbadhpnfoghbmhohmfbhondbae`, version 1.2.0. Existing profiles can extract over their installed folder and Reload. Test Walmart scan, comparison, save, Dashboard button, sync, remove, standalone comparison, sorting, pagination and product links. Test team OAuth with an allowlisted account, then an unlisted account, and sign out. Public users never need GitHub sign-in. GCP IAM remains independent for linked cloud consoles.

## 5. Local test

```bash
(cd frontend/extension && npm test)
bash run-tests.sh
mkdir -p .local
python3 cloud/scripts/package-extension.py .local/azure-preview-extension.zip
preview=$(mktemp -d "$PWD/.local/site-preview.XXXXXX")
python3 cloud/scripts/package-dashboard.py .local/azure-preview-extension.zip "$preview"
cp -R frontend/dashboard/tests "$preview/tests"
cp frontend/dashboard/package.json "$preview/package.json"
SMARTCART_SITE="$preview" node --test "$preview"/tests/*.test.js
PORT=8090 node "$preview/server.mjs"
```

Preview http://127.0.0.1:8090; public config intentionally blank, admin fails closed. Server tests simulate OAuth, not actual GitHub or Azure. Do not widen GCP CORS for preview. Stop with Ctrl-C.

## 6. GCP monitoring

Check for an existing dashboard in Google Cloud Shell; if absent, create it from updated main:

```bash
gcloud monitoring dashboards list --project=smartcart-cs6030 --filter='displayName="SmartCart Operations"'
gcloud monitoring dashboards create --project=smartcart-cs6030 --config-from-file=cloud/monitoring/dashboard.json
```

Only create if absent; charts are real request rate, errors, p95 latency and Cloud SQL CPU. Team operations shows a real authenticated catalog health probe, release information and authorized console links; it does not expose privileged telemetry or infra mutation controls. Prices are observed catalog data; do not claim universal live scraping or all-automated collection. Document actual provenance in report.

References: [App Service Linux pricing](https://azure.microsoft.com/en-us/pricing/details/app-service/linux/), [GitHub OAuth flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps), [App Service GitHub Actions deployment](https://learn.microsoft.com/en-us/azure/app-service/deploy-github-actions).
