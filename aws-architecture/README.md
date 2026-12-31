# Reports production rollout

Follow the [current deployment and privacy gates](../docs/REPORTING-LAUNCH.md) before deploying these stacks. Production inputs must also include evidence_public_key_pem. The private signing key must stay in SSM.

Orbit-App owns the state bucket, GitHub OIDC provider, public zone, alerts topic and SQS integration. This repository owns the reports API at `https://reports.joinorbit.org` in Mumbai. Use AWS account `634972096320`, region `ap-south-1`, Terraform 1.11+ and the **default** workspace for both reports stacks. Never select the Orbit-App `prod` workspace here.

| Directory | Ownership | Key in orbit-tfstate-634972096320 |
| --- | --- | --- |
| aws-architecture/bootstrap | Reports GitHub deployer and inline policy | `orbit-reports-bootstrap/terraform.tfstate` |
| aws-architecture | Lambda, runtime role, regional certificate, DNS records, HTTP API, logs and alarms | `orbit-reports/terraform.tfstate` |

## Local checks

From the repo root with Node 26 and a fresh Terraform data directory per stack, run the mock plans below. Keep both provider lockfiles in Git. Keep plans, state, tfvars and secrets private.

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

## Gates before provisioning

1. Review and apply each repository's bootstrap policy separately and verify all 120 IAM simulation checks against the live roles. The Orbit-App deployer may manage only the four existing functions and `report-dispatch-worker`. The reports deployer may manage only `prod-orbit-reports-api`. Check `GetAlias` and `UpdateAlias` on both the unqualified function ARN and its `:live` ARN. Lambda authorizes alias operations at function scope, so the workflow selects `live`. Merging into develop does not update AWS.
2. Confirm the existing reports bootstrap output `deployer_role_arn` matches the GitHub **production** environment secret `AWS_ROLE_ARN` (`arn:aws:iam::634972096320:role/prod-orbit-reports-github-deployer`). Restrict this environment to `release-prod` and zero tags. The trust policy requires audience `sts.amazonaws.com` and subject `repo:venkateshkamath@48375542/orbit-report-core-api@1466886692:environment:production`. Keep the environment rule in place because this subject omits the branch.
3. Confirm all scoped SSM SecureStrings use `alias/aws/ssm`. The reports Lambda reads `/orbit-reports/prod/MONGODB_URI` and the four credentials under the same prefix listed in the launch checklist. Only the dispatch worker needs the matching `/orbit/prod/REPORT_API_KEY` in Orbit-App. Keep values out of Terraform, CI, queue payloads and logs.
4. Confirm Atlas tier, auto-pause, cluster sharing, nodes, per-node limit and peak connections, other clients, storage, operation limits, reports-only DB user scope, network access from Lambda and expected peak traffic. Account for monitoring sockets and overlapping environments during promotions. Verify regional Lambda concurrency headroom for both stacks. Review worker throughput, API throttles and MongoDB limits together.
5. Record the approved settings in an ignored `aws-architecture/prod.tfvars`. Set the required `reports_capacity` object with four positive integers. Choose `lambda_concurrency` for reserved executions, `mongo_pool_size` for each client, `gateway_rate` for requests per second and `gateway_burst` for burst capacity. No defaults are provided. Test fixtures are synthetic.

## Provision and release after approval

Use a clean shell and review the approved diff from `develop` to `release-prod`. The bootstrap already exists. Do not recreate it. From the repository root run the following checks, stopping on any error.

```powershell
$env:AWS_PROFILE = 'orbit'
$env:AWS_REGION = 'ap-south-1'
aws sts get-caller-identity
terraform -chdir=aws-architecture init -reconfigure -lockfile=readonly
terraform -chdir=aws-architecture workspace show
terraform -chdir=aws-architecture plan -input=false -var-file=prod.tfvars -out=reports.tfplan
```

Verify the account and default workspace, approved capacity values and resources. Stop for unexpected replacements, deletes or changes to shared resources. Only after approval, run `terraform -chdir=aws-architecture apply reports.tfplan`. Allow time for ACM and DNS. The initial alias serves 503 until the first release and may trigger a 5xx alarm.

Confirm Atlas readiness and stack provisioning before merging into `release-prod`. Every push to that branch, including a PR merge, automatically starts **Deploy reports API**. After the tests pass and the GitHub production environment rules are satisfied, CI packages Node 26, assumes the reports role through OIDC, publishes a version and moves `live`. Publish again after changing Lambda environment settings.

- Check public `GET /health` for 200 and `{"ok":true}`. This verifies initialization, including SSM on cold starts. It skips MongoDB.
- Anonymous `GET /reports` must return 401 before DB connection. The gateway also routes authenticated creation, direct detail and evidence reads and flag-gated status changes. Keep both write flags disabled during initial validation.
- Use an approved synthetic report from a trusted backend. Check 201 for the first write, 200 with the same ID for a retry and the stored result via authenticated GET. Verify concurrent catchup retries produce one entry per reporter. Avoid logging bodies.
- The standalone server retains the legacy status migration and optional ban reactivation job. Lambda runs neither. Review any existing data migration separately before enabling consumers.
- Check the Lambda and gateway alarms, Atlas metrics and 14-day logs. Follow the Orbit-App `docs/REPORT_DISPATCH.md` rollout to connect the queue.

## Recovery

To pause new deployments, disable **Deploy reports API** in GitHub Actions and check for runs already in progress. CI tries to restore the previous alias version if smoke checks fail. After an interruption, inspect the alias and confirm the prior version before any manual rollback.

```powershell
aws lambda get-alias --function-name prod-orbit-reports-api --name live --region ap-south-1
aws lambda update-alias --function-name prod-orbit-reports-api --name live --function-version <previous-number> --revision-id <current-revision> --region ap-south-1
```

Pause the worker before rotating both SSM keys. Refresh both services with new versions because warm containers cache secrets. Verify delivery before resuming polling. A key mismatch sends rejected messages to quarantine. Code rollback alone leaves the changed secrets in place.
