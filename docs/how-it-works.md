# How reports work

Reference for anyone working on this service or on the Orbit API that calls it.

## The three pieces

| Piece | Repo | Who calls it |
| --- | --- | --- |
| Phone | `Orbit-App` `mobile` | The signed-in user |
| Orbit API | `Orbit-App` `backend` | The phone, with the user's access token |
| This service | `orbit-report-core-api` | Only the Orbit API, with a shared key |

The phone does not know this service exists. It posts to the Orbit API at `/api/reports`. The Orbit API is the only caller here.

## The key

`REPORT_API_KEY` is a shared secret between the Orbit API and this service. It is not a user password and it is not a JWT.

- The Orbit API keeps it in `backend/.env`.
- This service keeps the same string in `.env`.
- The phone `.env` does not have it. Do not put it in the app, in a client bundle, or in a response to the phone.

On each request the Orbit API sends it as the `x-api-key` header. This service compares that header to its own `REPORT_API_KEY`. A missing header, a wrong value, or a user access token all get `401`. The comparison does not stop at the first different character.

`REPORT_API_URL` on the Orbit API is where to send the report. Locally that is `http://localhost:8010`. This service does not need that URL. It only needs its own `PORT`, `MONGODB_URI`, and `REPORT_API_KEY`.

Use a MongoDB database that is not the Orbit app database. Reports must survive if the live catchup, user, or message is later edited or deleted.

## What happens when someone reports

1. The user picks a reason in the app: `spam`, `harassment`, `inappropriate`, `scam`, or `other`. They can add a note and a screenshot they already uploaded to Orbit.
2. The phone sends only that choice, plus the id of the user, catchup, or message. It does not send the profile, the event text, or the message body. Those can be faked on the device.
3. The Orbit API checks the caller is allowed to report that target. A person cannot report themselves. A host cannot report their own catchup. A system chat message cannot be reported. A message can be reported only by someone in that conversation.
4. The Orbit API reads the live row and builds a `snapshot`. That snapshot is the evidence.
5. The Orbit API answers the phone `202 { id, status: "accepted" }` immediately.
6. After that answer, it `POST`s the snapshot to this service. The phone is not waiting on this call.
7. If the call never lands, or this service returns `5xx`, the Orbit API tries twice more (after 1 second, then after 2 seconds). A `4xx` means the body was rejected, so it is not sent again.
8. This service writes the document and does not read Orbit again.

The app can say the report was sent while step 6 is still in progress. The `202` means the Orbit API accepted it, not that this service has stored it yet.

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

New reports start as `open`. The other statuses are `reviewed`, `actioned`, and `dismissed`. Nothing here changes status yet.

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
