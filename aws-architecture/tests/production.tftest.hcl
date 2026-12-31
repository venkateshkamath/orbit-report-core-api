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
  evidence_public_key_pem = "-----BEGIN PUBLIC KEY-----\nmock-only\n-----END PUBLIC KEY-----"
  reports_capacity        = { lambda_concurrency = 4, mongo_pool_size = 1, gateway_rate = 5, gateway_burst = 10 }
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
      aws_s3_bucket_public_access_block.evidence.block_public_policy &&
      aws_s3_bucket_public_access_block.evidence.restrict_public_buckets &&
      aws_cloudfront_origin_access_control.evidence.signing_behavior == "always" &&
      aws_cloudfront_distribution.evidence.default_cache_behavior[0].viewer_protocol_policy == "https-only" &&
      length(aws_cloudfront_distribution.evidence.default_cache_behavior[0].trusted_key_groups) == 1
    )
    error_message = "Evidence must require signed HTTPS requests through the private distribution."
  }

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
      toset(keys(aws_apigatewayv2_route.reports)) == toset(["GET /health", "GET /reports", "POST /reports", "GET /reports/{id}", "PATCH /reports/{id}/status", "GET /reports/{id}/evidence/{token}"])
    )
    error_message = "Expose only the six documented routes on the reports domain."
  }

  assert {
    condition = (
      aws_lambda_function.reports.environment[0].variables.SSM_SECRET_PREFIX == "/orbit-reports/prod/" &&
      length(aws_lambda_function.reports.environment[0].variables) == 6 &&
      aws_lambda_function.reports.environment[0].variables.REPORT_STATUS_UPDATES_ENABLED == "false" &&
      aws_lambda_function.reports.environment[0].variables.REPORT_DB_POOL_SIZE == "1" &&
      aws_lambda_function.reports.reserved_concurrent_executions == 4 &&
      aws_apigatewayv2_stage.reports.default_route_settings[0].throttling_rate_limit == 5 &&
      aws_apigatewayv2_stage.reports.default_route_settings[0].throttling_burst_limit == 10 &&
      aws_cloudwatch_metric_alarm.reports["4xx"].threshold == 5
    )
    error_message = "Check parameter isolation and the client error alarm threshold."
  }
}

run "closed_review" {
  command = plan
  assert {
    condition = (
      !var.enable_report_monitor && !var.enable_report_status_updates &&
      aws_cloudwatch_event_rule.review.state == "DISABLED" &&
      alltrue([for alarm in aws_cloudwatch_metric_alarm.review : !alarm.actions_enabled]) &&
      aws_cloudwatch_metric_alarm.review["OldestUnresolvedSeconds"].threshold == 86400 &&
      aws_cloudwatch_metric_alarm.review["PeakTargetReporters"].threshold == 5 &&
      aws_s3_bucket_public_access_block.evidence.block_public_acls &&
      aws_s3_bucket_public_access_block.evidence.ignore_public_acls &&
      one(aws_s3_bucket_server_side_encryption_configuration.evidence.rule).apply_server_side_encryption_by_default[0].sse_algorithm == "AES256" &&
      toset(aws_cloudfront_distribution.evidence.default_cache_behavior[0].allowed_methods) == toset(["GET", "HEAD"]) &&
      aws_cloudfront_origin_access_control.evidence.signing_protocol == "sigv4" &&
      !aws_s3_bucket.evidence.force_destroy
    )
    error_message = "Review defaults, alert thresholds or evidence controls failed."
  }
}
