terraform {
  required_version = ">= 1.7, < 2.0"
  required_providers {
    google-beta = {
      source  = "hashicorp/google-beta"
      version = "7.46.2"
    }
    google = {
      source  = "hashicorp/google"
      version = "~> 7.0"
    }
  }
  backend "gcs" {}
}
