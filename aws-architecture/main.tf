terraform {
  required_version = ">= 1.11.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.4"
    }
  }
  backend "s3" {
    bucket              = "orbit-tfstate-634972096320"
    key                 = "orbit-reports/terraform.tfstate"
    region              = "ap-south-1"
    allowed_account_ids = ["634972096320"]
    encrypt             = true
    use_lockfile        = true
  }
}

provider "aws" {
  region              = "ap-south-1"
  allowed_account_ids = ["634972096320"]
  default_tags {
    tags = { Environment = "prod", Project = "orbit-reports", ManagedBy = "terraform" }
  }
}

variable "reports_capacity" {
  description = "Required production limits after checking Atlas headroom and report traffic. No unbounded fallback."
  type = object({
    lambda_concurrency = number
    mongo_pool_size    = number
    gateway_rate       = number
    gateway_burst      = number
  })
  nullable = false
  validation {
    condition = alltrue([
      for value in values(var.reports_capacity) : try(value > 0 && value == floor(value), false)
    ])
    error_message = "Set all four capacity limits to positive integers."
  }
}

locals {
  name       = "prod-orbit-reports-api"
  domain     = "reports.joinorbit.org"
  ssm_prefix = "/orbit-reports/prod/"
}

data "aws_route53_zone" "orbit" {
  name         = "joinorbit.org"
  private_zone = false
}

data "aws_sns_topic" "alerts" {
  name = "prod-orbit-alerts"
}

resource "terraform_data" "workspace_guard" {
  lifecycle {
    precondition {
      condition     = terraform.workspace == "default"
      error_message = "Use the default workspace for the production-only reports stack."
    }
  }
}
