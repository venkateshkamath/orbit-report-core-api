terraform {
  required_version = ">= 1.11.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
  backend "s3" {
    bucket              = "orbit-tfstate-634972096320"
    key                 = "orbit-reports-bootstrap/terraform.tfstate"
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

# Orbit-App owns the account-wide provider, state bucket and public zone.
data "aws_iam_openid_connect_provider" "github" {
  url = "https://token.actions.githubusercontent.com"
}

locals {
  # GitHub enforces release-prod through the production environment's deployment rule.
  subject      = "repo:venkateshkamath@48375542/orbit-report-core-api@1466886692:environment:production"
  function_arn = "arn:aws:lambda:ap-south-1:634972096320:function:prod-orbit-reports-api"
}

resource "aws_iam_role" "deployer" {
  name = "prod-orbit-reports-github-deployer"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = data.aws_iam_openid_connect_provider.github.arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          "token.actions.githubusercontent.com:sub" = local.subject
        }
      }
    }]
  })

  lifecycle {
    precondition {
      condition     = terraform.workspace == "default"
      error_message = "Use the default workspace for the reports bootstrap stack."
    }
  }
}

resource "aws_iam_role_policy" "deployer" {
  name = "deploy-reports-code"
  role = aws_iam_role.deployer.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["lambda:GetFunctionConfiguration", "lambda:UpdateFunctionCode", "lambda:PublishVersion"]
        Resource = local.function_arn
      },
      {
        # Lambda checks the function ARN even when the CLI passes --name live.
        Effect   = "Allow"
        Action   = ["lambda:GetAlias", "lambda:UpdateAlias"]
        Resource = [local.function_arn, "${local.function_arn}:live"]
      }
    ]
  })
}

output "deployer_role_arn" {
  value = aws_iam_role.deployer.arn
}

output "github_subject" {
  value = local.subject
}
