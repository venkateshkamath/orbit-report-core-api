# Orbit report API

Start with the [reporting launch checklist](docs/REPORTING-LAUNCH.md) for the private evidence store, credential scopes, release sequence and operational checks.

See [AWS deployment and Orbit-App integration](aws-architecture/README.md) for the production stacks, secret setup and release procedure.

The reference for the flow, the shared key, and the stored snapshot is [docs/how-it-works.md](docs/how-it-works.md).

This service stores reports. The Orbit phone never calls it. The Orbit API (`Orbit-App` `backend`) accepts the report from the signed-in user, freezes a copy of what was reported, and sends that copy here.

A later edit or delete in Orbit does not change a report that is already stored.

## Flow

1. The app sends `POST /api/reports` to the Orbit API with the user's access token. The body is only the target, a report type, an optional description, and an optional private JPEG data URI.
2. Once queue submission is enabled, the Orbit API freezes a snapshot and waits for SQS to acknowledge it before returning `202`. Oversized submissions return `413`. An unavailable queue returns `503`.
3. A dedicated Orbit-App worker posts the queued snapshot here with the `x-api-key` header. The worker and service share `REPORT_API_KEY`.
4. The worker verifies the receipt ID. SQS retries transient failures. Permanent rejections and exhausted retries go to the reports dead-letter queue.

## What is stored

`target_type` is `user`, `catchup`, or `message`.

`report_type` is `spam`, `harassment`, `inappropriate`, `scam`, or `other`.

Screenshots are private opaque references. The top-level `reporter`, `report_type`, `description`, and `screenshot` are the first submission. `snapshot` is that first copy and is not replaced.

| Target | One document per | Snapshot |
| --- | --- | --- |
| `user` | reporter + user | Public profile, plus up to 5 catchups that person hosts from the past 7 days. Each catchup has an id, name, start time, and cover image. |
| `catchup` | catchup, shared by every reporter | Name, description, start time, place, host, and cover image. A missing image is `null`. |
| `message` | reporter + message | Sender, time, message type and related chat or event identifiers. Chat text and attachments are excluded. The reporter may provide a statement and separate private evidence. |

A second person reporting the same catchup is appended to `reporters`. The same person reporting again does not add a second entry. User and message reports stay one document per reporter.

The document id is a sha256 of `catchup:<id>` for a catchup, and of `<reporter id>:<type>:<target id>` for a user or message. The Orbit API uses the same derivation. Change it in both places or the two services will disagree.

## HTTP

All routes except health require `x-api-key`.

`GET /health` returns `{ "ok": true }`.

`POST /reports` creates a report, or returns the existing one. `201` is a new document. `200` means it already existed. For a catchup, `200` can also mean another reporter was appended.

`GET /reports` returns the latest 50 summaries plus the global unresolved count and oldest unresolved date. Select `status`, `target_type`, or use `outstanding=true` for the 50 oldest pending and under-review reports.

`GET /reports/{id}` retrieves a full report. `GET /reports/{id}/evidence/{token}` verifies the attachment belongs to that report and returns JPEG bytes encoded as base64. These reads require REPORT_READ_KEY. The ingestion key cannot read evidence.

`PATCH /reports/{id}/status` requires REPORT_STATUS_KEY and a positive integer expectedRevision. New records start at revision 1. Stale edits return 409. Express and Lambda both require REPORT_STATUS_UPDATES_ENABLED=true. Keep editing disabled on both the API and dashboard for this release.

Production startup does not create collections, build indexes or migrate statuses. Verify the indexes in `src/models/report.js` separately before launch. Only the validated local evidence sandbox can initialize its own schema.

## Run locally

Use Node 22 or newer and a separate reports database. For a new setup, copy
`.env.example` to `.env`. Keep your existing `.env` if you have one.

```bash
node -e "for (let i = 0; i < 3; i++) console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Put one generated value in each of `REPORT_API_KEY`, `REPORT_READ_KEY` and
`REPORT_STATUS_KEY` in `.env`. Keep all three distinct, even when status
editing is disabled. If you already have a local `.env`, keep your existing
keys and generate only the missing ones. Restart the server after editing `.env`.

```bash
npm install
npm run dev
```

The server listens on port `8010`. `npm test` uses an in-memory MongoDB.

For direct local reporting, the Orbit workspace launchers set
`NODE_ENV=development`, `REPORT_DELIVERY_MODE=local-http` and
`MONGODB_URI=mongodb://127.0.0.1:27017/orbit_reports_local`.
The standalone service binds to 127.0.0.1 in this mode. Match its
`REPORT_API_KEY` to the Orbit backend's local-only `REPORT_LOCAL_INGEST_KEY`.
Keep the web server's `REPORT_READ_KEY` and the status key distinct.
The services share the same absolute `REPORT_LOCAL_EVIDENCE_DIR` outside any
static directory. Local JPEGs are served only through the existing authenticated
evidence route after checking that the reference belongs to the report.
No SQS, S3 or CloudFront credentials are needed for this mode.

For a local worker test, use the following settings in the worker process. The Orbit API producer needs its own `REPORT_QUEUE_URL`.

```
REPORT_API_URL=http://localhost:8010
REPORT_API_KEY=<the same value as this service>
```
