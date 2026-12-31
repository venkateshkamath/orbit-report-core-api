# Enable on the published reports alias only after the scheduled handler is live.
variable "enable_report_monitor" {
  type    = bool
  default = false
}

resource "aws_cloudwatch_event_rule" "review" {
  name                = "${local.name}-review"
  schedule_expression = "rate(5 minutes)"
  state               = var.enable_report_monitor ? "ENABLED" : "DISABLED"
}

resource "aws_lambda_permission" "review" {
  statement_id  = "ScheduledReviewMetrics"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.reports.function_name
  qualifier     = aws_lambda_alias.live.name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.review.arn
}

resource "aws_cloudwatch_event_target" "review" {
  rule       = aws_cloudwatch_event_rule.review.name
  arn        = aws_lambda_alias.live.arn
  depends_on = [aws_lambda_permission.review]
}

resource "aws_cloudwatch_metric_alarm" "review" {
  for_each = {
    OldestUnresolvedSeconds = 86400
    PeakTargetReporters     = 5
  }
  alarm_name          = "${local.name}-${each.key}"
  namespace           = "Orbit/Reports"
  metric_name         = each.key
  comparison_operator = "GreaterThanOrEqualToThreshold"
  statistic           = "Maximum"
  threshold           = each.value
  period              = 600
  evaluation_periods  = 1
  actions_enabled     = var.enable_report_monitor
  treat_missing_data  = "breaching"
  alarm_actions       = [data.aws_sns_topic.alerts.arn]
}
