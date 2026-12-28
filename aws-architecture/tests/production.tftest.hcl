mock_provider "aws" {
  mock_data "aws_kms_alias" {
    defaults = { target_key_arn = "arn:aws:kms:ap-south-1:634972096320:key/12345678-1234-1234-1234-123456789012" }
  }
  mock_data "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:ap-south-1:634972096320:prod-orbit-alerts" }
  }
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
      length(aws_lambda_function.reports.environment[0].variables) == 2 &&
      aws_cloudwatch_metric_alarm.reports["4xx"].threshold == 5
    )
    error_message = "Check parameter isolation and the client error alarm threshold."
  }
}
