#!/usr/bin/env bash
# CI only. Build once, test those exact images, then publish immutable digests.
set -euo pipefail
mkdir -p .local
registry="${REGION:-us-central1}-docker.pkg.dev/${PROJECT:-}/smartcart"
components=(collector loader api)
input_key() {
  # Both workers share the ingestion contract; include all its tracked inputs.
  if [[ "$1" == api ]]; then
    git ls-tree -r HEAD -- backend/smartcart-api cloud/docker/Dockerfile.backend .dockerignore
  else
    git ls-tree -r HEAD -- data/ingestion
  fi | sha256sum | cut -d' ' -f1
}
case "${1:-}" in
  build)
    if [[ "$PUBLISH" == true ]]; then
      : "${PROJECT:?Configure GCP_PROJECT_ID}"
      gcloud auth configure-docker "$REGION-docker.pkg.dev" --quiet
    fi
    for component in "${components[@]}"; do
      local_image="smartcart-$component:ci"
      remote="$registry/$component:input-$(input_key "$component")"
      if [[ "$PUBLISH" == true ]] && docker pull "$remote"; then
        docker tag "$remote" "$local_image"
        echo "Reused $component; testing again for this commit."
      elif [[ "$component" == api ]]; then
        docker build -f cloud/docker/Dockerfile.backend -t "$local_image" .
      else
        docker build -f "data/ingestion/Dockerfile.$component" -t "$local_image" data/ingestion
      fi
    done
    ;;
  test)
    batch=$(mktemp -d)
    chmod 777 "$batch" # isolated CI runner, non-root image writes fixture batch
    trap 'docker rm -f smartcart-api-ci >/dev/null 2>&1 || true; sudo -n rm -rf -- "$batch"' EXIT
    docker run --rm --init --shm-size=512m --network none -e RUN_BROWSER_SMOKE=1 \
      --entrypoint python -v "$PWD/data/ingestion/tests:/app/tests:ro" \
      smartcart-collector:ci -m unittest tests.test_scraping -v
    docker run --rm --network none --entrypoint python \
      -v "$PWD/data/ingestion/tests:/app/tests:ro" -v "$batch:/batch" \
      smartcart-collector:ci -m tests.create_offline_batch --output-dir /batch
    for attempt in 1 2; do
      docker run --rm --network host -v "$batch:/batch:ro" \
        -e DB_HOST=127.0.0.1 -e DB_PORT=5432 -e DB_NAME=smartcart \
        -e DB_USER=smartcart -e DB_PASSWORD=integration-only smartcart-loader:ci \
        --manifest-uri /batch/manifests/ci-offline-batch.json
    done
    docker run -d --name smartcart-api-ci --network host \
      -e SPRING_PROFILES_ACTIVE=db,local-test \
      -e DB_URL=jdbc:postgresql://127.0.0.1:5432/smartcart \
      -e DB_USER=smartcart -e DB_PASSWORD=integration-only smartcart-api:ci
    for attempt in $(seq 1 60); do
      if curl -fsS --max-time 5 http://127.0.0.1:8080/api/v1/health | jq -e '.catalog == "UP"' >/dev/null; then break; fi
      sleep 2
    done
    curl -fsS --max-time 10 http://127.0.0.1:8080/api/v1/health | jq -e '.catalog == "UP"'
    # The fixture has one variant and three offers; derive its identity from the DB.
    product=$(docker exec "$PG_CONTAINER" psql -U smartcart -d smartcart -Atc \
      "SELECT json_build_object('product',json_build_object('brand',brand,'model',manufacturer_model)) FROM catalog.product_variants LIMIT 1")
    curl -fsS --max-time 10 -H 'Content-Type: application/json' -d "$product" \
      http://127.0.0.1:8080/api/v1/compare | jq -e '.status == "RESOLVED" and .exactMatches.total == 3 and .similarProducts.total == 0'
    docker logs --tail 20 smartcart-api-ci
    ;;
  publish)
    [[ "$PUBLISH" == true && "$GITHUB_REF" == refs/heads/main ]]
    gcloud auth configure-docker "$REGION-docker.pkg.dev" --quiet
    images='{}'
    for component in "${components[@]}"; do
      remote="$registry/$component:input-$(input_key "$component")"
      docker tag "smartcart-$component:ci" "$remote"
      docker push "$remote"
      digest=$(gcloud artifacts docker images describe "$remote" --project "$PROJECT" --format='value(image_summary.digest)')
      [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
      # Confirm the remote digest is one actually published/pulled by this Docker daemon.
      ref="$registry/$component@$digest"
      docker pull "$ref"
      [[ "$(docker image inspect "smartcart-$component:ci" --format '{{.Id}}')" == "$(docker image inspect "$ref" --format '{{.Id}}')" ]]
      images=$(jq -c --arg k "$component" --arg v "$ref" '. + {($k):$v}' <<< "$images")
    done
    schema=$(git ls-tree -r HEAD -- data/ingestion/sql | sha256sum | cut -d' ' -f1)
    jq -n --arg commit "$GITHUB_SHA" --arg run "$GITHUB_RUN_ID" --arg attempt "$GITHUB_RUN_ATTEMPT" \
      --arg schema "$schema" --argjson images "$images" \
      '{commit:$commit,runId:$run,attempt:$attempt,schema:$schema,images:$images}' > .local/release.json
    cat .local/release.json >> "$GITHUB_STEP_SUMMARY"
    ;;
  *) echo 'Usage: images.sh build|test|publish' >&2; exit 2;;
esac
