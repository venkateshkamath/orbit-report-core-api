mock_provider "aws" {
  mock_data "aws_kms_alias" {
    defaults = { target_key_arn = "arn:aws:kms:ap-south-1:634972096320:key/12345678-1234-1234-1234-123456789012" }
  }
  mock_data "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:ap-south-1:634972096320:prod-orbit-alerts" }
  }
}

# Synthetic fixtures only. Real limits must be supplied by the operator.
variables {
  reports_capacity = { lambda_concurrency = 3, mongo_pool_size = 1, gateway_rate = 4, gateway_burst = 5 }
}

run "reject_unbounded_capacity" {
  command = plan
  variables {
    reports_capacity = { lambda_concurrency = -1, mongo_pool_size = 1, gateway_rate = 4, gateway_burst = 5 }
  }
  expect_failures = [var.reports_capacity]
}

run "production_contract" {
  command = plan

  assert {
    condition = (
      aws_lambda_function.reports.runtime == "nodejs26.x" &&
      aws_lambda_function.reports.handler == "src/lambda.handler" &&
      aws_lambda_function.reports.publish &&
      aws_lambda_alias.live.name == "live" &&
      aws_lambda_permission.gateway.qualifier == "live"
    )
    error_message = "The HTTP API must invoke a published version through live."
  }

  assert {
    condition = (
      aws_apigatewayv2_api.reports.disable_execute_api_endpoint &&
      aws_apigatewayv2_domain_name.reports.domain_name == "reports.joinorbit.org" &&
      toset(keys(aws_apigatewayv2_route.reports)) == toset(["GET /health", "GET /reports", "POST /reports"])
    )
    error_message = "Expose only the three documented routes on the reports domain."
  }

  assert {
    condition = (
      aws_lambda_function.reports.environment[0].variables.SSM_SECRET_PREFIX == "/orbit-reports/prod/" &&
      length(aws_lambda_function.reports.environment[0].variables) == 3 &&
      aws_lambda_function.reports.environment[0].variables.REPORT_DB_POOL_SIZE == "1" &&
      aws_lambda_function.reports.reserved_concurrent_executions == 3 &&
      aws_apigatewayv2_stage.reports.default_route_settings[0].throttling_rate_limit == 4 &&
      aws_apigatewayv2_stage.reports.default_route_settings[0].throttling_burst_limit == 5 &&
      aws_cloudwatch_metric_alarm.reports["4xx"].threshold == 5
    )
    error_message = "Check parameter isolation and the client error alarm threshold."
  }
}
