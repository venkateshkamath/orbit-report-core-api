mock_provider "aws" {
  mock_data "aws_iam_openid_connect_provider" {
    defaults = { arn = "arn:aws:iam::634972096320:oidc-provider/token.actions.githubusercontent.com" }
  }
}

run "deployer_contract" {
  command = plan

  assert {
    condition = one(jsondecode(aws_iam_role.deployer.assume_role_policy).Statement).Condition.StringEquals == {
      "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
      "token.actions.githubusercontent.com:sub" = "repo:venkateshkamath@48375542/orbit-report-core-api@1466886692:environment:production"
    }
    error_message = "Require the AWS STS audience and the exact reports production environment subject."
  }

  assert {
    condition = jsondecode(aws_iam_role_policy.deployer.policy) == {
      Version = "2012-10-17"
      Statement = [
        {
          Effect   = "Allow"
          Action   = ["lambda:GetFunctionConfiguration", "lambda:UpdateFunctionCode", "lambda:PublishVersion"]
          Resource = "arn:aws:lambda:ap-south-1:634972096320:function:prod-orbit-reports-api"
        },
        {
          Effect = "Allow"
          Action = ["lambda:GetAlias", "lambda:UpdateAlias"]
          Resource = [
            "arn:aws:lambda:ap-south-1:634972096320:function:prod-orbit-reports-api",
            "arn:aws:lambda:ap-south-1:634972096320:function:prod-orbit-reports-api:live"
          ]
        }
      ]
    }
    error_message = "Require the reports function ARN for alias operations and exclude all other functions."
  }
}
