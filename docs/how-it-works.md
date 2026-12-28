# How reports work

Reference for anyone working on this service or on the Orbit API that calls it.

## Mobile reporting with SQS enabled

| Piece | Repo | Who calls it |
| --- | --- | --- |
| Phone | `Orbit-App` `mobile` | The signed-in user |
| Orbit API | `Orbit-App` `backend` | The phone, with the user's access token |
| Dispatch worker | `Orbit-App` `backend` | Dedicated SQS event source |
| This service | `orbit-report-core-api` | Dispatch worker with a shared key |

The phone posts to the Orbit API at `/api/reports`. Keep the dashboard disconnected until its status contract is reviewed.

## The key

`REPORT_API_KEY` is shared between the dispatch worker and this service.

- In AWS, the worker reads `/orbit/prod/REPORT_API_KEY` from SSM. The API producer has no need for this key.
- The reports Lambda reads `/orbit-reports/prod/REPORT_API_KEY`. Local tests can use a synthetic key on both sides.
- The phone `.env` does not have it. Do not put it in the app, in a client bundle, or in a response to the phone.

The worker sends the key in the `x-api-key` header. A missing header, a wrong value or a user access token gets `401` before the Lambda connects to MongoDB.

`REPORT_API_URL` on the worker points to this service. Locally that is `http://localhost:8010`.

Use a MongoDB database that is not the Orbit app database. Reports must survive if the live catchup, user, or message is later edited or deleted.

## What happens when someone reports

1. The user picks a reason in the app: `spam`, `harassment`, `inappropriate`, `scam`, or `other`. They can add a note and a screenshot they already uploaded to Orbit.
2. The phone sends only that choice, plus the id of the user, catchup, or message. It does not send the profile, the event text, or the message body. Those can be faked on the device.
3. The Orbit API checks the caller is allowed to report that target. A person cannot report themselves. A host cannot report their own catchup. A system chat message cannot be reported. A message can be reported only by someone in that conversation.
4. The Orbit API reads the live row and builds a `snapshot`. That snapshot is the evidence.
5. The API enforces a 192 KiB snapshot limit and a 240 KiB serialized message limit. It returns `413` for excess size or `503` if submission is disabled or unconfirmed.
6. After SQS returns a message ID, the API answers the phone `202 { id, status: "accepted" }`. Storage in MongoDB may still be pending.
7. The worker sends the snapshot to `POST /reports` and checks that the ID in the `200` or `201` receipt matches. The service writes independently of the live Orbit data.
8. Network failures, mismatched receipts, `408`, `425`, `429` and server errors trigger retries. Other client errors go directly to the dedicated dead-letter queue. A failed quarantine write also triggers a retry.

## What each snapshot contains

The snapshot is frozen at submit time. A rename, an edit, or a delete afterward does not rewrite it.

**User.** Public profile: id, username, display name, bio, avatar, city. Also up to 5 catchups that person hosts, with `start_at` in the last 7 days, newest first. Fewer than 5 if that week has fewer. Each one has an id, name, start time, and cover image. No image is `null`.

**Catchup.** Id, name, description, start time, place name, address, city, host id and username, and the cover image. No image is `null`.

**Message.** The text, any image, who sent it, and when. If the conversation belongs to a catchup, the snapshot also has that catchup's id, name, and host. A direct message has `event: null`. The reporter is stored on the report document, not copied again inside the snapshot.

## One row, or one row per person

The document id is a sha256 hex string. Both services compute it the same way. If you change the formula, change it in both repos.

- Catchup: `sha256("catchup:" + catchup id)`. Every reporter shares one document. The first snapshot stays. Each later person is appended to `reporters` with their own reason, note, screenshot, and time. The same person reporting again does not add a second entry.
- User or message: `sha256(reporter id + ":" + type + ":" + target id)`. Two people reporting the same user or the same message get two documents.

`reporter`, `report_type`, `description`, and `screenshot` on the document are the first submission. `reporters` is the full list, including that first person.

New reports start as `pending`. The other statuses are `under_review`, `resolved` and `action_taken`. The standalone server handles legacy status migration and status changes. Lambda does not schedule jobs or expose PATCH.

## Routes on this service

`GET /health` is open. Everything else requires `x-api-key`.

`POST /reports` stores a report. `201` means a new document. `200` means the document already existed. For a catchup, `200` can also mean another reporter was appended.

`GET /reports` returns the latest 50. Optional filters: `status`, `target_type`.

## Run it

Node 22 or newer.

```bash
cp .env.example .env
npm install
npm run dev
```

The process listens on port `8010`. `npm test` uses an in-memory database and does not touch the `.env` database.
