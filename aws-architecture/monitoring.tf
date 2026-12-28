resource "aws_cloudwatch_metric_alarm" "reports" {
  for_each = {
    "4xx"       = { gateway = true, threshold = 5 }
    "5xx"       = { gateway = true, threshold = 1 }
    "Errors"    = { gateway = false, threshold = 1 }
    "Throttles" = { gateway = false, threshold = 1 }
  }

  alarm_name          = "${local.name}-${each.key}"
  namespace           = each.value.gateway ? "AWS/ApiGateway" : "AWS/Lambda"
  metric_name         = each.key
  dimensions          = each.value.gateway ? tomap({ ApiId = aws_apigatewayv2_api.reports.id }) : tomap({ FunctionName = aws_lambda_function.reports.function_name })
  comparison_operator = "GreaterThanOrEqualToThreshold"
  statistic           = "Sum"
  threshold           = each.value.threshold
  period              = 300
  evaluation_periods  = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = [data.aws_sns_topic.alerts.arn]
  ok_actions          = [data.aws_sns_topic.alerts.arn]
}
