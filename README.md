# Orbit report API

See [AWS deployment and Orbit-App integration](aws-architecture/README.md) for the production stacks, secret setup and release procedure.

The reference for the flow, the shared key, and the stored snapshot is [docs/how-it-works.md](docs/how-it-works.md).

This service stores reports. The Orbit phone never calls it. The Orbit API (`Orbit-App` `backend`) accepts the report from the signed-in user, freezes a copy of what was reported, and sends that copy here.

A later edit or delete in Orbit does not change a report that is already stored.

## Flow

1. The app sends `POST /api/reports` to the Orbit API with the user's access token. The body is only the target, a report type, an optional description, and an optional screenshot URL.
2. Once queue submission is enabled, the Orbit API freezes a snapshot and waits for SQS to acknowledge it before returning `202`. Oversized submissions return `413`. An unavailable queue returns `503`.
3. A dedicated Orbit-App worker posts the queued snapshot here with the `x-api-key` header. The worker and service share `REPORT_API_KEY`.
4. The worker verifies the receipt ID. SQS retries transient failures. Permanent rejections and exhausted retries go to the reports dead-letter queue.

## What is stored

`target_type` is `user`, `catchup`, or `message`.

`report_type` is `spam`, `harassment`, `inappropriate`, `scam`, or `other`.

The top-level `reporter`, `report_type`, `description`, and `screenshot` are the first submission. `snapshot` is that first copy and is not replaced.

| Target | One document per | Snapshot |
| --- | --- | --- |
| `user` | reporter + user | Public profile, plus up to 5 catchups that person hosts from the past 7 days. Each catchup has an id, name, start time, and cover image. |
| `catchup` | catchup, shared by every reporter | Name, description, start time, place, host, and cover image. A missing image is `null`. |
| `message` | reporter + message | Message text, sender, and the catchup plus host when the chat belongs to a catchup. A direct message has `event: null`. |

A second person reporting the same catchup is appended to `reporters`. The same person reporting again does not add a second entry. User and message reports stay one document per reporter.

The document id is a sha256 of `catchup:<id>` for a catchup, and of `<reporter id>:<type>:<target id>` for a user or message. The Orbit API uses the same derivation. Change it in both places or the two services will disagree.

## HTTP

All routes except health require `x-api-key`.

`GET /health` returns `{ "ok": true }`.

`POST /reports` creates a report, or returns the existing one. `201` is a new document. `200` means it already existed. For a catchup, `200` can also mean another reporter was appended.

`GET /reports` lists the latest 50. Optional query: `status`, `target_type`.

New reports start as `pending`. Other statuses are `under_review`, `resolved` and `action_taken`. The standalone server retains status updates, migration and optional ban reactivation. The Lambda exposes only the three routes above. Keep the dashboard disconnected during mobile rollout.

## Run locally

Node 22 or newer. Use a database that is not the Orbit app database.

```bash
cp .env.example .env
npm install
npm run dev
```

The server listens on port `8010`. `npm test` uses an in-memory MongoDB.

For a local worker test, use the following settings in the worker process. The Orbit API producer needs its own `REPORT_QUEUE_URL`.

```
REPORT_API_URL=http://localhost:8010
REPORT_API_KEY=<the same value as this service>
```
