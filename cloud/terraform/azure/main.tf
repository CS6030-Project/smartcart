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
  subscription_id = var.subscription_id
  # Register Microsoft.Web once as the subscription owner before apply.
  resource_provider_registrations = "none"
}

variable "subscription_id" {
  type        = string
  description = "Azure subscription ID selected explicitly by the operator."
}

variable "location" {
  type    = string
  default = "East US 2"
}

resource "azurerm_resource_group" "smartcart" {
  name     = "smartcart-rg"
  location = var.location
  tags     = { project = "smartcart", course = "CS6030" }
}

resource "azurerm_static_web_app" "dashboard" {
  name                = "smartcart-dashboard"
  resource_group_name = azurerm_resource_group.smartcart.name
  location            = azurerm_resource_group.smartcart.location
  sku_tier            = "Free"
  sku_size            = "Free"
  tags                = { project = "smartcart", course = "CS6030" }
}

output "dashboard_origin" {
  value = "https://${azurerm_static_web_app.dashboard.default_host_name}"
}

output "resource_group" {
  value = azurerm_resource_group.smartcart.name
}

output "app_name" {
  value = azurerm_static_web_app.dashboard.name
}
