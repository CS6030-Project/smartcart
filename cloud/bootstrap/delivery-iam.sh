#!/usr/bin/env bash
# One-time upgrade of the EXISTING SmartCart federation. Run as a project admin.
# Does not recreate resources, access secrets, change database data or deploy images.
set -euo pipefail
PROJECT=${PROJECT_ID:-smartcart-cs6030}
REGION=${REGION:-us-central1}
REPOSITORY=CS6030-Project/smartcart
REPO_ID=1449935331
ORG_ID=353088412
NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
POOL="principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/smartcart-gh"
PUBLISHER="smartcart-image-ci@$PROJECT.iam.gserviceaccount.com"
DEPLOYER="smartcart-app-cd@$PROJECT.iam.gserviceaccount.com"
TERRAFORM="smartcart-tf@$PROJECT.iam.gserviceaccount.com"

# Fail before making changes if the existing infrastructure is not present.
gcloud iam workload-identity-pools providers describe github --project "$PROJECT" --location global --workload-identity-pool smartcart-gh >/dev/null
gcloud artifacts repositories describe smartcart --project "$PROJECT" --location "$REGION" >/dev/null
gcloud run services describe smartcart-api --project "$PROJECT" --region "$REGION" >/dev/null
gcloud iam service-accounts describe "$DEPLOYER" --project "$PROJECT" >/dev/null
gcloud iam service-accounts describe "$TERRAFORM" --project "$PROJECT" >/dev/null
if ! gcloud iam service-accounts describe "$PUBLISHER" --project "$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts create smartcart-image-ci --project "$PROJECT" --display-name='SmartCart image publisher (CI only)'
fi
# Exact workflow_ref, not just repository membership, separates CI/CD/Terraform trust.
# Retain the original numeric repository/owner/main restriction.
mapping="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.delivery_role=assertion.workflow_ref == '$REPOSITORY/.github/workflows/01-ci.yml@refs/heads/main' ? 'publisher' : assertion.workflow_ref == '$REPOSITORY/.github/workflows/10-release.yml@refs/heads/main' ? 'deployer' : assertion.workflow_ref == '$REPOSITORY/.github/workflows/20-ops-terraform.yml@refs/heads/main' ? 'terraform' : 'other'"
gcloud iam workload-identity-pools providers update-oidc github --project "$PROJECT" --location global --workload-identity-pool smartcart-gh \
  --attribute-mapping "$mapping" \
  --attribute-condition "assertion.repository_id == '$REPO_ID' && assertion.repository_owner_id == '$ORG_ID' && assertion.ref == 'refs/heads/main'"
for entry in "publisher:$PUBLISHER" "deployer:$DEPLOYER" "terraform:$TERRAFORM"; do
  role=${entry%%:*}; account=${entry#*:}
  gcloud iam service-accounts add-iam-policy-binding "$account" --project "$PROJECT" \
    --role roles/iam.workloadIdentityUser --member "$POOL/attribute.delivery_role/$role" --condition=None --quiet >/dev/null
done
# The publisher can write images, never deploy services or jobs.
gcloud artifacts repositories add-iam-policy-binding smartcart --project "$PROJECT" --location "$REGION" \
  --role roles/artifactregistry.writer --member "serviceAccount:$PUBLISHER" --condition=None --quiet >/dev/null
gcloud artifacts repositories add-iam-policy-binding smartcart --project "$PROJECT" --location "$REGION" \
  --role roles/artifactregistry.reader --member "serviceAccount:$DEPLOYER" --condition=None --quiet >/dev/null
# Existing deployer has Cloud Run developer and runtime actAs privileges from bootstrap.
# Add only what the controlled release needs for health checks and execution guards.
gcloud run services add-iam-policy-binding smartcart-api --project "$PROJECT" --region "$REGION" \
  --role roles/run.invoker --member "serviceAccount:$DEPLOYER" --condition=None --quiet >/dev/null
for role in roles/workflows.invoker roles/cloudscheduler.viewer; do
  gcloud projects add-iam-policy-binding "$PROJECT" --role "$role" --member "serviceAccount:$DEPLOYER" --condition=None --quiet >/dev/null
done
# Remove old broad federation grants, only after installing all replacement grants.
old="$POOL/attribute.repository_id/$REPO_ID"
for account in "$DEPLOYER" "$TERRAFORM" "$PUBLISHER"; do
  policy=$(gcloud iam service-accounts get-iam-policy "$account" --project "$PROJECT" --format=json)
  if jq -e --arg old "$old" 'any(.bindings[]?; .role=="roles/iam.workloadIdentityUser" and (.condition==null) and any(.members[]?; .==$old))' <<< "$policy" >/dev/null; then
    gcloud iam service-accounts remove-iam-policy-binding "$account" --project "$PROJECT" \
      --role roles/iam.workloadIdentityUser --member "$old" --condition=None --quiet >/dev/null
  fi
done
policy=$(gcloud projects get-iam-policy "$PROJECT" --format=json)
if jq -e --arg member "serviceAccount:$DEPLOYER" 'any(.bindings[]?; .role=="roles/artifactregistry.writer" and (.condition==null) and any(.members[]?; .==$member))' <<< "$policy" >/dev/null; then
  gcloud projects remove-iam-policy-binding "$PROJECT" --role roles/artifactregistry.writer \
    --member "serviceAccount:$DEPLOYER" --condition=None --quiet >/dev/null
fi
printf '\nSet GitHub repository variable:\nGCP_IMAGE_PUBLISH_SA=%s\n' "$PUBLISHER"
printf 'Delivery IAM upgraded. Do not rerun the original bootstrap (it restores broad grants).\n'
