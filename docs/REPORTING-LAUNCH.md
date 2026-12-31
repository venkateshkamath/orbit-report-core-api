# Reporting launch checklist

This is a release candidate. Keep intake off until a separately approved production activation. Start with one named administrator. Do not share their session with future moderators. Require a separate signed identity for each future moderator.

## Approved initial test values

Use the following overrides in the Report API test inputs after checking Atlas capacity. They leave editing and the schedule off. The real public PEM must be supplied separately.

```hcl
reports_capacity = {
  lambda_concurrency = 4
  mongo_pool_size    = 1
  gateway_rate       = 5
  gateway_burst      = 10
}
enable_report_status_updates = false
enable_report_monitor        = false
```

Keep the app API at 40 reserved executions and 20 attempts per authenticated user per hour. In the isolated worker test use report_dispatch_concurrency = 2 after publishing the worker. This also caps the mapping at two. Keep enable_report_submission = false until the producer test is approved. The application measures UTF-8 JSON against a 192 KiB snapshot and 240 KiB full envelope. The deployed queue is set to 256 KiB.

## Rollout order

1. Review changes against the actual release branches. Orbit-App's integration checkout differs from release-aws, particularly in chat secret hydration and the Lambda deployment workflow. Port only reviewed changes and retain the release branch's MSG_KEYS and MSG_KEY_CURRENT handling. Review saved Terraform plans in each stack. Stop on unrelated changes, deletes or replacements. Production workflows may publish automatically on push.
2. Before any clients, check database access, TLS, encryption at rest, free connections per Atlas node, shared workloads, storage and connection peaks under representative load. Include monitoring sockets and deployment overlap. Set the Atlas alert using measured headroom. Verify the two new report indexes. Inventory old status names and public media separately. Migrate legacy statuses if present before trusting unresolved totals. Do not run a bulk deletion or silently republish old URLs.
3. Seed independent random SecureStrings and a CloudFront signing key outside Terraform. Use distinct values for each role in the table below. Check the runtime policies and app API-only write grant. Supply the corresponding CloudFront public PEM via evidence_public_key_pem. Never put private signing keys, credentials or report contents in Terraform inputs, CI output, browser configuration or Expo variables.
4. Provision the reports stack first. Use a freshly reviewed plan for the default workspace. The dedicated encrypted bucket and signed CloudFront distribution add storage, request and transfer costs. Confirm public blocks, denial of direct S3 and unsigned CDN GET, rejection after expiry, successful authenticated retrieval and no CDN caching. The distribution uses its AWS hostname. Reject HTTP. Keep the previous releases and their configuration available for rollback.
5. Deploy the Report API and verify its live alias. Anonymous GET and each wrong-scope key must be denied. A synthetic insert must yield 201, a replay 200 with the same ID and an authorized detail read must return the original data. Test conflicting revisions from two sessions. Activate the review schedule only after the published Lambda supports it. Verify the metrics arrive and confirm the alarm recipient with a separately approved test notification.
6. Deploy Vercel preview with server-only credentials, ADMIN_USER, ADMIN_PASS, ADMIN_SESSION_SECRET (32+ characters), REPORT_API_URL, ORBIT_API_URL, REPORT_STATUS_UPDATES_ENABLED=false and ADMIN_MODERATION_ENABLED=false. Test authentication, oldest-first review, refresh, stale conflicts, cache isolation and screenshot access. Enable each write flag only in the approved environment. For status updates set enable_report_status_updates on the Report API, republish and then enable the web flag. For moderation set enable_admin_api_key on the Orbit API before enabling the web flag. For cleanup use enable_ban_cleanup on the Orbit API plus the separately scheduled caller. Use synthetic users for temporary/permanent bans, expiry, restoration and notification tests. Check audit identity. Verify old sessions are invalidated when moving to named identities.
7. On the base prod workspace keep submission disabled, confirm the dedicated queues and REPORT_WORKER_PROVISIONED=true in CI, publish actual worker code, and check live points to a release commit. Verify handler and all five aliases. Only then test worker concurrency 2 with mapping maximum 2, batch 1 and window 0. The worker timeout is 30 seconds and visibility is 180 seconds. Recompute visibility as six times timeout plus window if either changes. Do not mix notification and report queues. Confirm DLQ redrive after five receives, immediate quarantine of permanent rejections and qualified retries of transient failures.
8. Use an isolated production-equivalent environment for a 100/minute burst followed by 1,000 distinct reports in ten minutes. Measure end-to-end from accepted enqueue to stored ID. Target average worker time below 800 ms, 95% stored within 30 seconds, no loss, no duplicate rows, no unexpected DLQ entries and backlog drained within five minutes. Repeat with valid screenshots and realistic reads. Confirm API Gateway throttles, Lambda errors and Atlas connections meet the limits. Local loopback results cannot certify these checks.
9. Release the mobile build with the private upload flow before accepting evidence. Older builds use public chat uploads. Block or retire those clients before rollout and investigate existing public copies. Verify both iOS and Android with upload failure, queue failure, retry and no loss of the draft. Confirm the public dashboard bundle actually has /orbit-admin/reports and that anonymous requests fail.
10. After explicit approval, enable submission, republish the app API and check REPORT_QUEUE_URL and REPORT_EVIDENCE_BUCKET on the promoted version. Run a controlled signed-in delivery using a dedicated synthetic account and unique target and match the 202 ID to a stored report. Verify the dashboard opens the evidence. Observe at low traffic before widening. Stop on missing receipts, evidence access failure, DLQ entries, rising age, sustained throttles or Atlas saturation. Pause intake by promoting a known queue-disabled API or removing its queue setting and republishing. Preserve queues and evidence. Pause the consumer as needed. Drain safely within four days and inspect the dedicated 14-day DLQ before ID-checked replay.

## Credential boundaries

| Credential | Servers | Scope |
|---|---|---|
| REPORT_API_KEY | Dispatch worker and Report API | POST /reports only |
| REPORT_READ_KEY | Dashboard server and Report API | GET list, detail, evidence |
| REPORT_STATUS_KEY | Dashboard server and Report API | PATCH status with expectedRevision |
| EVIDENCE_SIGNING_KEY | Report API only | Short-lived signed CloudFront fetch, server only |
| ADMIN_API_KEY | Dashboard server and Orbit API | Account and content moderation |
| BAN_CLEANUP_KEY | Cleanup job and Orbit API | Expiring ban list and guarded cleanup |

SSM prefixes are /orbit-reports/prod/ for Report API secrets and /orbit/prod/ for the worker and Orbit API. Retain MONGODB_URI under the reports prefix. The cleanup cron belongs to the standalone process. An AWS-only deployment needs an independently configured scheduled caller if cleanup audit records are required. Authentication stops enforcing expired bans even without cleanup.

## Evidence policy pending privacy review

Only authenticated members may report. Screenshots are optional. Accept a JPEG of up to 2 MiB and four megapixels, re-encode without uploaded metadata and store it separately. Fail closed if storage is absent. Keep only an opaque reference in the queue. Message reports carry metadata only. Never copy chat text, ciphertext or chat attachments. Show reporter statements and separately supplied evidence only in authenticated details. Do not log bodies, signed URLs, credentials, user messages or screenshots. No shared caches or public links. A report count alone never authorizes account or content actions.

Preserve originals needed by an open investigation or documented hold. Restrict access to authorized administrators. Record the reviewer, decision and time. Before deleting, verify investigation closure, legal holds, appeal needs and the approved retention schedule. Require explicit authorization and an audit record covering both the object and database references. Include backups and any older public copies in the review. Do not set automatic expiry until privacy and legal review is complete. A failed enqueue or a repeated report with a different attachment can leave an unreferenced object. Reconcile against stored reports and both queues, including messages in flight, before any removal. No automatic orphan deletion is enabled.

## Synthetic delivery check

Use a protected job with a unique approved synthetic user and target pair per run. Supply ORBIT_API_URL and REPORT_API_URL as HTTPS origins, SYNTHETIC_USER_JWT, SYNTHETIC_TARGET_ID, REPORT_READ_KEY and CONFIRM_SYNTHETIC_WRITE=yes. Run `node scripts/check-delivery.cjs` only with write approval. This creates a real report and polls the direct detail endpoint for 30 seconds, verifying the exact fresh marker. Route a nonzero exit or a missed run to the alert destination. The job must have no ban or status key. Do not include tokens or report data in notifications. Coordinate cleanup and suppress synthetic cases from human review only under an approved process.

## Initial monitoring thresholds

Use the Orbit alerts topic. Warn on a queue age above 120 seconds for two minutes, critical at 300 seconds, any DLQ item, repeated 5xx intake failures and a burst of 100 accepted submissions per minute. Review unresolved items after 24 hours and flag five distinct reporters on one outstanding target for human review. The aggregate review monitor runs every five minutes when enabled. Investigate missing data. Confirm notification receipt, Atlas headroom and a working synthetic end-to-end probe before launch.
