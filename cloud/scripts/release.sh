#!/usr/bin/env bash
# Manual delivery only. Live resources are never touched by CI.
set -euo pipefail
manifest=.local/release.json
summary() { printf '%s\n' "$*" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"; }
fail() { echo "ERROR: $*" >&2; exit 1; }
image() { jq -er --arg key "$1" '.images[$key]' "$manifest"; }
schema() { jq -er '.schema' "$manifest" | cut -c1-40; }
run_args=(--project "$PROJECT" --region "$REGION" --quiet)
workflow_args=(--project "$PROJECT" --location "$REGION")
job_json() { gcloud run jobs describe "smartcart-$1" "${run_args[@]}" --format=json; }
job_image() { jq -er '.spec.template.spec.template.spec.containers[0].image // .template.template.containers[0].image'; }
service_json() { gcloud run services describe smartcart-api "${run_args[@]}" --format=json; }
resolve_digest() {
  if [[ "$1" =~ @sha256:[0-9a-f]{64}$ ]]; then printf '%s\n' "$1"; return; fi
  local digest repo
  digest=$(gcloud artifacts docker images describe "$1" --project "$PROJECT" --format='value(image_summary.digest)')
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || fail "Cannot resolve rollback image $1"
  repo=${1%:*}; printf '%s@%s\n' "$repo" "$digest"
}
# Cloud Run can report the linux/amd64 manifest digest rather than the OCI index
# digest recorded by CI. Accept only an exact digest or a verified child manifest
# of the immutable requested image; never accept an unrelated digest.
api_digest_matches() {
  local actual=${1##*@} ref=$2 raw
  [[ "$actual" =~ ^sha256:[0-9a-f]{64}$ && "$ref" =~ @sha256:[0-9a-f]{64}$ ]] || fail 'Invalid API image digest.'
  [[ "$actual" != "${ref##*@}" ]] || return 0

  # The release identity already has Artifact Registry reader access.
  gcloud auth configure-docker "$REGION-docker.pkg.dev" --quiet >/dev/null || fail 'Cannot configure registry authentication for API digest verification.'
  raw=$(docker buildx imagetools inspect --raw "$ref") || fail 'Cannot inspect immutable API image manifest.'
  jq -e 'type == "object" and ((.manifests // []) | type == "array")' <<< "$raw" >/dev/null || fail 'Invalid API image manifest response.'
  jq -e --arg digest "$actual" '
    any(.manifests[]?;
      .digest == $digest and
      .platform.os == "linux" and .platform.architecture == "amd64" and
      (.mediaType == "application/vnd.oci.image.manifest.v1+json" or
       .mediaType == "application/vnd.docker.distribution.manifest.v2+json"))
  ' <<< "$raw" >/dev/null
}
verify() {
  [[ "$GITHUB_REF" == refs/heads/main ]] || fail 'Dispatch from main only.'
  local sha=${RELEASE_SHA:-$GITHUB_SHA} run attempt ref prefix component
  [[ "$sha" =~ ^[a-f0-9]{40}$ ]] || fail 'Use a full 40-character commit SHA.'
  git merge-base --is-ancestor "$sha" "$GITHUB_SHA" || fail 'Commit is not in dispatched main history.'
  run=$(gh api --method GET "repos/$GITHUB_REPOSITORY/actions/workflows/01-ci.yml/runs" \
    -f branch=main -f head_sha="$sha" -f status=success -f per_page=100 \
    --jq '.workflow_runs | map(select(.event == "push" or .event == "workflow_dispatch")) | first // empty')
  [[ -n "$run" ]] || fail 'No successful full CI for this exact main commit.'
  attempt=$(jq -er '.run_attempt' <<< "$run")
  run=$(jq -er '.id' <<< "$run")
  mkdir -p .local; rm -f "$manifest"
  gh run download "$run" --repo "$GITHUB_REPOSITORY" --name "release-$sha-$attempt" --dir .local
  jq -e --arg sha "$sha" --arg run "$run" --arg attempt "$attempt" \
    '.commit == $sha and .runId == $run and .attempt == $attempt and (.schema|test("^[a-f0-9]{64}$"))' "$manifest" >/dev/null
  for component in api collector loader; do
    ref=$(image "$component")
    prefix="$REGION-docker.pkg.dev/$PROJECT/smartcart/$component@"
    [[ "$ref" == "$prefix"* && "${ref#"$prefix"}" =~ ^sha256:[0-9a-f]{64}$ ]] || fail "Invalid $component image reference."
  done
  summary "### Release $sha — validated CI run $run (attempt $attempt)"
  summary "Scope: $SCOPE; execute ingestion: $EXECUTE_INGESTION"
  [[ "$SCOPE" != frontend ]] || fail 'Frontend release will be enabled after integration.'
  [[ "$EXECUTE_INGESTION" != true || "$SCOPE" != api ]] || fail 'Ingestion execution requires all or ingestion scope.'
}
assert_idle() {
  # Require scheduler paused; this is not a lock against a human starting a job in Console.
  local scheduler active job executions
  scheduler=$(gcloud scheduler jobs describe smartcart-daily-ingestion "${workflow_args[@]}" --format='value(state)')
  [[ "$scheduler" == PAUSED ]] || fail 'Pause smartcart-daily-ingestion before changing workers.'
  active=$(gcloud workflows executions list smartcart-ingestion "${workflow_args[@]}" \
    --filter='state=ACTIVE OR state=QUEUED' --format=json)
  jq -e 'length == 0' <<< "$active" >/dev/null || fail 'An ingestion workflow is active or queued.'
  for job in collector loader; do
    executions=$(gcloud run jobs executions list --job "smartcart-$job" "${run_args[@]}" --format=json)
    jq -e 'all(.[]; (.status.completionTime // .completionTime // "") != "")' <<< "$executions" >/dev/null || fail "An execution of $job is unfinished."
  done
}
workers() {
  assert_idle
  local wanted_schema prior_schema component current previous ref
  wanted_schema=$(schema)
  prior_schema=$(job_json loader | jq -r '.metadata.labels["smartcart-schema"] // .labels["smartcart-schema"] // ""')
  if [[ "$prior_schema" != "$wanted_schema" && "$SCHEMA_CONFIRMED" != true ]]; then
    fail 'Review/apply additive SQL migrations first, then check schema_confirmed (also confirm old API compatibility).'
  fi
  # Record both prior images and schema labels before changing either job.
  for component in collector loader; do
    current=$(job_json "$component")
    previous=$(resolve_digest "$(job_image <<< "$current")")
    jq -n --arg ref "$previous" --arg label "$(jq -r '.metadata.labels["smartcart-schema"] // .labels["smartcart-schema"] // ""' <<< "$current")" \
      '{image:$ref,label:$label}' > ".local/previous-$component.json"
  done
  local changed=()
  rollback_workers() {
    local rc=$? c old label
    trap - EXIT
    if ((rc != 0)); then
      for c in "${changed[@]}"; do
        old=$(jq -r '.image' ".local/previous-$c.json"); label=$(jq -r '.label' ".local/previous-$c.json")
        if [[ -n "$label" ]]; then
          gcloud run jobs update "smartcart-$c" "${run_args[@]}" --image "$old" --update-labels "smartcart-schema=$label" || echo "MANUAL ROLLBACK REQUIRED: $c $old"
        else
          gcloud run jobs update "smartcart-$c" "${run_args[@]}" --image "$old" --remove-labels smartcart-schema || echo "MANUAL ROLLBACK REQUIRED: $c $old"
        fi
      done
    fi
    exit "$rc"
  }
  trap rollback_workers EXIT
  for component in collector loader; do
    ref=$(image "$component"); previous=$(jq -r '.image' ".local/previous-$component.json")
    summary "$component: previous $previous; requested $ref"
    if [[ "$ref" == "$previous" && "$(jq -r '.label' ".local/previous-$component.json")" == "$wanted_schema" ]]; then
      summary "$component unchanged; skipped."
    else
      changed+=("$component")
      gcloud run jobs update "smartcart-$component" "${run_args[@]}" --image "$ref" --update-labels "smartcart-schema=$wanted_schema"
      [[ "$(resolve_digest "$(job_json "$component" | job_image)")" == "$ref" ]] || fail "Unexpected $component image after update."
      summary "$component deployed."
    fi
  done
  trap - EXIT
}
execute_ingestion() {
  assert_idle
  # A failed or timed-out run blocks the dependent API release; never undo database writes automatically.
  gcloud workflows run smartcart-ingestion "${workflow_args[@]}" --data='{}' --format=json > .local/ingestion-execution.json
  jq -e '.state == "SUCCEEDED"' .local/ingestion-execution.json >/dev/null || fail 'Ingestion did not succeed.'
  summary "Ingestion succeeded: $(jq -r '.name' .local/ingestion-execution.json)"
}
api_prepare() {
  local installed current live latest ref digest candidate url status
  installed=$(job_json loader | jq -r '.metadata.labels["smartcart-schema"] // .labels["smartcart-schema"] // ""')
  [[ "$installed" == "$(schema)" ]] || fail 'Deploy the matching ingestion/schema release first (scope all or ingestion).'
  current=$(service_json)
  jq -e '.spec.template.spec.containers[0].env | any(.name=="LOGGING_STRUCTURED_FORMAT_CONSOLE" and .value=="logstash")' <<< "$current" >/dev/null || fail 'Apply Terraform logging configuration before API release.'
  jq -e '.spec.template.spec.containers[0].env | any(.name=="SPRING_PROFILES_ACTIVE" and .value=="db")' <<< "$current" >/dev/null || fail 'Apply Terraform database profile before API release.'
  jq -e --arg sa "smartcart-api-ro@$PROJECT.iam.gserviceaccount.com" '.spec.template.spec.serviceAccountName == $sa and (.spec.template.spec.containers[0].env | any(.name=="SPRING_DATASOURCE_USERNAME" and .value=="smartcart_api_reader")) and (.spec.template.spec.containers[0].env | any(.name=="SPRING_DATASOURCE_PASSWORD" and .valueFrom.secretKeyRef.name=="smartcart-api-db-password"))' <<< "$current" >/dev/null || fail 'Apply dedicated API reader service account and credentials before release.'
  url=$(jq -er '.status.url // .uri' <<< "$current")
  # Real anonymous call checks that Cloud Run is not publicly invokable (including IAM check disabled).
  status=$(curl -sS --max-time 20 -o /dev/null -w '%{http_code}' "$url/api/v1/health")
  [[ "$status" == 401 || "$status" == 403 ]] || fail 'Cloud Run is not demonstrably IAM-private; apply infrastructure first.'
  # The live traffic map, not latestCreatedRevision, is the rollback target.
  live=$(jq -er '[.status.traffic[] | select((.percent // 0)>0) | "\(.revisionName)=\(.percent)"] | join(",") | select(length>0)' <<< "$current")
  printf '%s\n' "$live" > .local/previous-traffic
  ref=$(image api)
  latest=$(jq -er '.status.latestReadyRevisionName' <<< "$current")
  digest=$(gcloud run revisions describe "$latest" "${run_args[@]}" --format='value(status.imageDigest)')
  summary "API previous traffic: $live; latest ready image: $digest; requested $ref"
  # Configuration updates can leave a newer template than the active revision. Only skip a fully current revision.
  if [[ "$live" == "$latest=100" && "$(jq -r '.status.latestCreatedRevisionName' <<< "$current")" == "$latest" ]] && \
     api_digest_matches "$digest" "$ref" && \
     jq -e '.spec.template.spec.containers[0].env | any(.name=="LOGGING_STRUCTURED_FORMAT_CONSOLE" and .value=="logstash")' <<< "$current" >/dev/null; then
    candidate="$url"
    printf '%s\n' "$latest" > .local/candidate-revision
    echo true > .local/api-skipped
    summary 'API image/configuration unchanged; smoke testing existing live revision.'
  else
    # The new revision stays at zero traffic until authenticated health and schema checks pass.
    gcloud run deploy smartcart-api "${run_args[@]}" --image "$ref" --no-traffic \
      --tag sc-candidate --revision-suffix "r${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
    current=$(service_json)
    candidate=$(jq -er '.status.traffic[] | select(.tag=="sc-candidate") | .url' <<< "$current")
    latest=$(jq -er '.status.traffic[] | select(.tag=="sc-candidate") | .revisionName' <<< "$current")
    printf '%s\n' "$latest" > .local/candidate-revision
    echo false > .local/api-skipped
    digest=$(gcloud run revisions describe "$latest" "${run_args[@]}" --format='value(status.imageDigest)')
    api_digest_matches "$digest" "$ref" || fail 'Candidate digest does not match manifest or its linux/amd64 child.'
  fi
  printf 'service_url=%s\ncandidate_url=%s\n' "$url" "$candidate" >> "$GITHUB_OUTPUT"
}
api_smoke() {
  : "${ID_TOKEN:?Missing authenticated smoke-test token}"
  local url=$1 status
  curl -fsS --retry 3 --retry-all-errors --max-time 30 -H "X-Serverless-Authorization: Bearer $ID_TOKEN" \
    "$url/api/v1/health" | jq -e '.status=="UP" and .catalog=="UP"'
  # IAM access alone must not authorize a shopping request. Firebase positive test comes after Gateway integration.
  status=$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' -H "X-Serverless-Authorization: Bearer $ID_TOKEN" \
    -H 'Content-Type: application/json' -d '{"product":{"brand":"LG","model":"OLED65C6PUA"}}' "$url/api/v1/compare")
  [[ "$status" == 401 || "$status" == 403 ]] || fail "Expected customer-token rejection, got HTTP $status."
}
api_promote() {
  local revision previous
  revision=$(cat .local/candidate-revision); previous=$(cat .local/previous-traffic)
  if [[ "$(cat .local/api-skipped)" == true ]]; then summary 'API smoke tests passed; no traffic change.'; return; fi
  rollback_api() {
    local rc=$?
    trap - EXIT
    if ((rc != 0)); then
      gcloud run services update-traffic smartcart-api "${run_args[@]}" --to-revisions "$previous" || echo "MANUAL ROLLBACK REQUIRED: $previous"
    fi
    exit "$rc"
  }
  trap rollback_api EXIT
  gcloud run services update-traffic smartcart-api "${run_args[@]}" --to-revisions "$revision=100"
  api_smoke "$SERVICE_URL"
  service_json | jq -e --arg r "$revision" '[.status.traffic[] | select((.percent // 0)>0)] | length==1 and .[0].revisionName==$r and .[0].percent==100' >/dev/null
  trap - EXIT
  summary "API promoted: $revision; rollback traffic: $previous"
  gcloud run services update-traffic smartcart-api "${run_args[@]}" --remove-tags sc-candidate || echo 'Candidate tag cleanup failed; remove it manually.'
}
case "${1:-}" in
  verify) verify;;
  idle) assert_idle;;
  workers) workers;;
  ingest) execute_ingestion;;
  api-prepare) api_prepare;;
  api-smoke) api_smoke "$CANDIDATE_URL";;
  api-promote) api_promote;;
  *) fail 'Unknown release command';;
esac
