# Reports production rollout

This repo owns one HTTP API at `https://reports.joinorbit.org` in Mumbai. Use the existing local `orbit` AWS profile for Terraform. GitHub Actions assumes a separate role for code deployments. Never put IAM user credentials in GitHub.

| Owner | Resources | S3 key in orbit-tfstate-634972096320 |
| --- | --- | --- |
| Orbit-App | Existing state bucket, OIDC provider, public zone, alerts topic and four base functions | Existing base keys, unchanged |
| Reports bootstrap | Reports deployer role and its inline policy | `orbit-reports-bootstrap/terraform.tfstate` |
| Reports main | Lambda, runtime IAM, regional certificate, DNS records, HTTP API, logs and alarms | `orbit-reports/terraform.tfstate` |

Use Terraform 1.11+ and the **default** workspace in both directories. Do not select the base `prod` workspace here. The S3 backends use encryption and native lock files. Commit both provider lockfiles. Never copy base state, provider directories, tfvars or credentials into this repo.

## Local verification

From the repo root, run the following checks using Node 26. The Terraform tests run plans with a mock AWS provider. Neither test applies resources.

```powershell
npm ci --ignore-scripts
node -e "require('mongodb-memory-server').MongoBinary.getPath()"
npm test -- --runInBand
terraform -chdir=aws-architecture fmt -recursive -check
foreach ($stack in 'aws-architecture/bootstrap', 'aws-architecture') {
  terraform "-chdir=$stack" init -backend=false
  terraform "-chdir=$stack" validate
  terraform "-chdir=$stack" test
}
```

## 1. Resolve cross-repo access first

In **Orbit-App** on `release-aws`, review `aws-architecture/bootstrap/main.tf`. The existing `prod-orbit-github-deployer` policy permits code updates to `prod-orbit-*`, which also matches the planned reports Lambda. Before creating that function, replace the wildcard in the base Lambda policy with the four base functions and their qualified ARNs. For example, inside the existing policy statement use

```hcl
Resource = flatten([
  for suffix in ["api-service", "websocket-service", "notification-worker", "reminder-tick"] : [
    "arn:aws:lambda:${var.aws_region}:${local.account_id}:function:${each.key}-${var.project_name}-${suffix}",
    "arn:aws:lambda:${var.aws_region}:${local.account_id}:function:${each.key}-${var.project_name}-${suffix}:*"
  ]
])
```

Review and apply this policy in the existing base bootstrap stack using its normal procedure. Verify that the base deployer cannot update `prod-orbit-reports-api` or its alias. The reports role cannot restrict permissions held by the base role.

## 2. Prepare secrets outside Terraform

Create these **SecureString** parameters in `ap-south-1` using `alias/aws/ssm`. Use the AWS console or your normal protected provisioning process. Keep values out of CLI history, state, logs and Git.

| Name | Value |
| --- | --- |
| `/orbit-reports/prod/MONGODB_URI` | Dedicated reports database URI and database user. Verify Atlas reachability from Lambda without a VPC. |
| `/orbit-reports/prod/REPORT_API_KEY` | New high-entropy service key |
| `/orbit/prod/REPORT_API_KEY` | Same key for the base API |

The Lambda role can read only the two reports parameters. The base functions share an execution role with access to the base prefix. Limiting the configured key list to the API avoids a cold-start dependency in the other three functions. Separate execution roles would be needed to isolate their IAM access.

## 3. Provision from the reports repo root

Review each plan before applying it. These PowerShell commands are for the operator during rollout.

```powershell
$env:AWS_PROFILE = 'orbit'
aws sts get-caller-identity
terraform -chdir=aws-architecture/bootstrap init
terraform -chdir=aws-architecture/bootstrap workspace show
terraform -chdir=aws-architecture/bootstrap plan -out=bootstrap.tfplan
terraform -chdir=aws-architecture/bootstrap apply bootstrap.tfplan
```

Expect account `634972096320`, workspace `default` and two managed resources in bootstrap. The deploy job uses the GitHub environment `production`. Its [OIDC subject](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws) identifies that environment and omits the branch. Before applying, verify that the environment allows only the exact branch `release-prod` and no tags. Keep the AWS trust condition scoped to the exact subject `repo:venkateshkamath@48375542/orbit-report-core-api@1466886692:environment:production` and audience `sts.amazonaws.com`.

After bootstrap, verify that the `production` environment secret `AWS_ROLE_ARN` matches the `deployer_role_arn` output. The expected ARN is `arn:aws:iam::634972096320:role/prod-orbit-reports-github-deployer`. Only the deploy job requests an OIDC token.

```powershell
terraform -chdir=aws-architecture init
terraform -chdir=aws-architecture workspace show
terraform -chdir=aws-architecture plan -out=reports.tfplan
terraform -chdir=aws-architecture apply reports.tfplan
```

Stop for unexpected replacements, deletes or changes to shared resources. Allow time for ACM validation and DNS. The initial alias deliberately serves 503 until the first real release. A pre-release request may trigger a 5xx alarm.

## 4. Release and verify

Protect `release-prod` and restrict who can push to it. Review its differences from `main` before publishing the workflow. A push to `release-prod` with the workflow included triggers a production deployment. A manual run must also select that branch. The workflow uses OIDC, tests on Node 26, packages production dependencies and source, publishes a version and moves `live`. Terraform ignores subsequent code and alias version changes. Changes to Lambda configuration require a newly published version and promotion.

- `GET /health` must return 200 with `{"ok":true}`. On cold start it requires SSM hydration. It does not connect to MongoDB.
- Anonymous `GET /reports` must return 401. The adapter currently connects to MongoDB on report routes, so a connection failure returns 503. Never log report bodies during verification.
- Before enabling the caller, use a trusted backend to submit an approved synthetic report and verify its ID through authenticated reads. Avoid real user content. A repeated identical submission should return 200 after the initial 201.
- Review 14-day Lambda and HTTP access logs. Gateway throttling starts at 10 requests/second with burst 20. The Lambda is unreserved. Watch Atlas connections under load. CloudWatch sends alarms to `prod-orbit-alerts` for five 4xx responses or one 5xx, Lambda error or throttle in five minutes. The anonymous smoke check contributes a 4xx.

The workflow attempts to restore the prior version on failed smoke checks using an alias revision guard. If interrupted, inspect `live` and the recorded previous version before manual rollback.

```powershell
aws lambda get-alias --function-name prod-orbit-reports-api --name live --region ap-south-1
aws lambda update-alias --function-name prod-orbit-reports-api --name live --function-version <previous-number> --revision-id <current-revision> --region ap-south-1
```

## 5. Connect Orbit-App after verification

In **Orbit-App** `release-aws`, edit only the `aws_lambda_function.api_service` environment in `aws-architecture/lambda.tf`. Replace its `variables = local.lambda_env_vars` with

```hcl
variables = local.is_prod ? merge(local.lambda_env_vars, {
  REPORT_API_URL  = "https://reports.joinorbit.org"
  SSM_SECRET_KEYS = join(",", concat(local.secret_env_keys, ["REPORT_API_KEY"]))
}) : local.lambda_env_vars
```

The caller appends `/reports`. Leave the shared key list unchanged. Confirm the base parameter exists before updating the API, review the base production plan, then publish and promote the base API through its own release process. Verify the mobile reporting path all the way to storage. Never send the key to a phone or browser.

**Delivery risk.** At base revision `bf57da18`, `backend/src/handlers/reportsHandler.js` sends 202 and calls `dispatchReport` without awaiting it. [Lambda can freeze background work](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html) after the response. A 202 does not confirm storage. The caller retries network failures and 5xx but drops 4xx, including 429. A durable queue handoff before acknowledging the request is a separate backend change.

**Rotation.** Coordinate a maintenance window for both SSM key paths and any future web API caller. Warm containers cache secrets. Refresh both sides with new versions and verify delivery. A single-key rollout can temporarily cause 401s. Rolling back code alone does not restore SSM values.

Known application limits remain in place. Concurrent catchup retries can duplicate reporters, list filters lack enum validation and the latest-50 query sorts without a creation-time index and returns full snapshots.
