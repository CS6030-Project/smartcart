terraform {
  required_version = ">= 1.6.0"
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.0"
    }
  }
}

provider "azurerm" {
  features {}
  subscription_id                 = var.subscription_id
  resource_provider_registrations = "none"
}

variable "subscription_id" {
  type        = string
  description = "Existing Azure for Students subscription ID."
}

variable "location" {
  type    = string
  default = "North Central US"
}

variable "app_name" {
  type    = string
  default = "smartcart-cs6030-dashboard"
}

resource "azurerm_resource_group" "smartcart" {
  name     = "smartcart-rg"
  location = var.location
  tags     = { project = "smartcart", course = "CS6030" }
}

resource "azurerm_service_plan" "dashboard" {
  name                = "smartcart-dashboard-plan"
  resource_group_name = azurerm_resource_group.smartcart.name
  location            = azurerm_resource_group.smartcart.location
  os_type             = "Linux"
  sku_name            = "F1"
  tags                = { project = "smartcart", course = "CS6030" }
}

resource "azurerm_linux_web_app" "dashboard" {
  name                                           = var.app_name
  resource_group_name                            = azurerm_resource_group.smartcart.name
  location                                       = azurerm_resource_group.smartcart.location
  service_plan_id                                = azurerm_service_plan.dashboard.id
  https_only                                     = true
  ftp_publish_basic_authentication_enabled       = false
  webdeploy_publish_basic_authentication_enabled = true
  tags                                           = { project = "smartcart", course = "CS6030" }

  site_config {
    always_on           = false
    ftps_state          = "Disabled"
    minimum_tls_version = "1.2"
    app_command_line    = "node /home/site/wwwroot/server.mjs"
    application_stack {
      node_version = "22-lts"
    }
  }

  app_settings = {
    SCM_DO_BUILD_DURING_DEPLOYMENT = "false"
    WEBSITE_WEBDEPLOY_USE_SCM      = "true"
  }

  # Runtime OAuth credentials are set by the operator outside Terraform/Git.
  lifecycle {
    ignore_changes = [app_settings]
  }
}

output "dashboard_origin" {
  value = "https://${azurerm_linux_web_app.dashboard.default_hostname}"
}

output "resource_group" {
  value = azurerm_resource_group.smartcart.name
}

output "app_name" {
  value = azurerm_linux_web_app.dashboard.name
}
