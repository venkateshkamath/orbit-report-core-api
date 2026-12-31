resource "aws_cloudwatch_log_group" "lambda" {
  name              = "/aws/lambda/${local.name}"
  retention_in_days = 14
}

resource "aws_iam_role" "runtime" {
  name = "${local.name}-runtime"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

data "aws_kms_alias" "ssm" {
  name = "alias/aws/ssm"
}

locals {
  secret_arns = [
    for key in ["MONGODB_URI", "REPORT_API_KEY", "REPORT_READ_KEY", "REPORT_STATUS_KEY", "EVIDENCE_SIGNING_KEY"] :
    "arn:aws:ssm:ap-south-1:634972096320:parameter${local.ssm_prefix}${key}"
  ]
}

resource "aws_iam_role_policy" "runtime" {
  name = "reports-runtime"
  role = aws_iam_role.runtime.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.lambda.arn}:*"
      },
      {
        Effect   = "Allow"
        Action   = "ssm:GetParameters"
        Resource = local.secret_arns
      },
      {
        Effect   = "Allow"
        Action   = "kms:Decrypt"
        Resource = data.aws_kms_alias.ssm.target_key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                      = "ssm.ap-south-1.amazonaws.com"
            "kms:EncryptionContext:PARAMETER_ARN" = local.secret_arns
          }
        }
      }
    ]
  })
}

# Fail closed until the first code deployment. CI owns all subsequent releases.
data "archive_file" "placeholder" {
  type        = "zip"
  output_path = "${path.module}/dummy.zip"
  source {
    filename = "src/lambda.js"
    content  = "exports.handler = async () => ({statusCode: 503, body: 'Service unavailable'});"
  }
}

resource "aws_lambda_function" "reports" {
  function_name                  = local.name
  role                           = aws_iam_role.runtime.arn
  runtime                        = "nodejs26.x"
  architectures                  = ["arm64"]
  handler                        = "src/lambda.handler"
  filename                       = data.archive_file.placeholder.output_path
  source_code_hash               = data.archive_file.placeholder.output_base64sha256
  publish                        = true
  memory_size                    = 512
  timeout                        = 15
  reserved_concurrent_executions = var.reports_capacity.lambda_concurrency

  environment {
    variables = {
      REPORT_STATUS_UPDATES_ENABLED = tostring(var.enable_report_status_updates)
      EVIDENCE_DOMAIN               = aws_cloudfront_distribution.evidence.domain_name
      EVIDENCE_KEY_ID               = aws_cloudfront_public_key.evidence.id
      NODE_ENV                      = "production"
      SSM_SECRET_PREFIX             = local.ssm_prefix
      REPORT_DB_POOL_SIZE           = tostring(var.reports_capacity.mongo_pool_size)
    }
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
  depends_on = [aws_iam_role_policy.runtime]
}

resource "aws_lambda_alias" "live" {
  name             = "live"
  function_name    = aws_lambda_function.reports.function_name
  function_version = aws_lambda_function.reports.version

  lifecycle {
    ignore_changes = [function_version]
  }
}
