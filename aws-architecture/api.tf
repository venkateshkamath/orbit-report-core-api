resource "aws_acm_certificate" "reports" {
  domain_name       = local.domain
  validation_method = "DNS"
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "validation" {
  zone_id = data.aws_route53_zone.orbit.zone_id
  name    = one(aws_acm_certificate.reports.domain_validation_options).resource_record_name
  type    = one(aws_acm_certificate.reports.domain_validation_options).resource_record_type
  records = [one(aws_acm_certificate.reports.domain_validation_options).resource_record_value]
  ttl     = 60
}

resource "aws_acm_certificate_validation" "reports" {
  certificate_arn         = aws_acm_certificate.reports.arn
  validation_record_fqdns = [aws_route53_record.validation.fqdn]
}

resource "aws_apigatewayv2_domain_name" "reports" {
  domain_name = local.domain
  domain_name_configuration {
    certificate_arn = aws_acm_certificate_validation.reports.certificate_arn
    endpoint_type   = "REGIONAL"
    security_policy = "TLS_1_2"
  }
}

resource "aws_apigatewayv2_api" "reports" {
  name                         = local.name
  protocol_type                = "HTTP"
  disable_execute_api_endpoint = true
}

resource "aws_apigatewayv2_integration" "reports" {
  api_id                 = aws_apigatewayv2_api.reports.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_alias.live.invoke_arn
  integration_method     = "POST"
  payload_format_version = "2.0"
  timeout_milliseconds   = 16000
}

variable "enable_report_status_updates" {
  type        = bool
  default     = false
  description = "Allow the status credential to change reports on the published API."
}

resource "aws_apigatewayv2_route" "reports" {
  for_each  = toset(["GET /health", "GET /reports", "POST /reports", "GET /reports/{id}", "PATCH /reports/{id}/status", "GET /reports/{id}/evidence/{token}"])
  api_id    = aws_apigatewayv2_api.reports.id
  route_key = each.key
  target    = "integrations/${aws_apigatewayv2_integration.reports.id}"
}

resource "aws_lambda_permission" "gateway" {
  statement_id  = "ReportsHttpApi"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.reports.function_name
  qualifier     = aws_lambda_alias.live.name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.reports.execution_arn}/$default/*/*"
}

resource "aws_cloudwatch_log_group" "access" {
  name              = "/aws/apigateway/${local.name}"
  retention_in_days = 14
}

resource "aws_apigatewayv2_stage" "reports" {
  api_id      = aws_apigatewayv2_api.reports.id
  name        = "$default"
  auto_deploy = true
  default_route_settings {
    throttling_burst_limit = var.reports_capacity.gateway_burst
    throttling_rate_limit  = var.reports_capacity.gateway_rate
  }
  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.access.arn
    format = jsonencode({
      requestId = "$context.requestId"
      route     = "$context.routeKey"
      status    = "$context.status"
      latency   = "$context.responseLatency"
    })
  }
}

resource "aws_apigatewayv2_api_mapping" "reports" {
  api_id      = aws_apigatewayv2_api.reports.id
  domain_name = aws_apigatewayv2_domain_name.reports.id
  stage       = aws_apigatewayv2_stage.reports.id
}

resource "aws_route53_record" "reports" {
  zone_id = data.aws_route53_zone.orbit.zone_id
  name    = local.domain
  type    = "A"
  alias {
    name                   = aws_apigatewayv2_domain_name.reports.domain_name_configuration[0].target_domain_name
    zone_id                = aws_apigatewayv2_domain_name.reports.domain_name_configuration[0].hosted_zone_id
    evaluate_target_health = false
  }
  depends_on = [aws_apigatewayv2_api_mapping.reports, aws_lambda_permission.gateway]
}

output "report_api_url" {
  value = "https://${local.domain}"
}

output "lambda_alias_arn" {
  value = aws_lambda_alias.live.arn
}
