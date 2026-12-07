# Keep the legacy runtime identity and its old secret grant for revision rollback.
# The new runtime identity has no permission to read the loader password.
resource "google_service_account" "api_reader" {
  project      = var.project_id
  account_id   = "smartcart-api-ro"
  display_name = "SmartCart read-only API runtime"
}

resource "google_project_iam_member" "api_reader_sql" {
  project = var.project_id
  role    = "roles/cloudsql.client"
  member  = "serviceAccount:${google_service_account.api_reader.email}"
}

# Created out of band with the PostgreSQL login; do not read its secret value into state.
data "google_secret_manager_secret" "api_reader" {
  project   = var.project_id
  secret_id = "smartcart-api-db-password"
}

resource "google_secret_manager_secret_iam_member" "api_reader_password" {
  project   = var.project_id
  secret_id = data.google_secret_manager_secret.api_reader.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.api_reader.email}"
}

resource "google_service_account" "gateway" {
  project      = var.project_id
  account_id   = "smartcart-gateway"
  display_name = "SmartCart API Gateway backend identity"
}

resource "google_cloud_run_v2_service_iam_member" "gateway_invoke" {
  project  = var.project_id
  location = google_cloud_run_v2_service.api.location
  name     = google_cloud_run_v2_service.api.name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.gateway.email}"
}

resource "google_api_gateway_api" "smartcart" {
  provider     = google-beta
  project      = var.project_id
  api_id       = "smartcart-api"
  display_name = "SmartCart Comparison API"
  depends_on   = [google_project_service.required]
}

resource "google_api_gateway_api_config" "smartcart" {
  provider             = google-beta
  project              = var.project_id
  api                  = google_api_gateway_api.smartcart.api_id
  api_config_id_prefix = "sc-"
  display_name         = "SmartCart Firebase JWT routes"

  gateway_config {
    backend_config {
      google_service_account = google_service_account.gateway.email
    }
  }

  openapi_documents {
    document {
      path     = "smartcart.yaml"
      contents = base64encode(templatefile("${path.module}/gateway.openapi.yaml.tftpl", {
        backend_url  = google_cloud_run_v2_service.api.uri
        service_host = google_api_gateway_api.smartcart.managed_service
        auth_project = var.auth_project_id != "" ? var.auth_project_id : var.project_id
      }))
    }
  }

  lifecycle {
    create_before_destroy = true
  }

  depends_on = [google_cloud_run_v2_service_iam_member.gateway_invoke]
}

resource "google_api_gateway_gateway" "smartcart" {
  provider     = google-beta
  project      = var.project_id
  region       = var.region
  gateway_id   = "smartcart-gateway"
  api_config   = google_api_gateway_api_config.smartcart.id
  display_name = "SmartCart Gateway"
}
