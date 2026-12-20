# WarmthGrid

[![CI](https://github.com/Rachel602144/warmthgrid/actions/workflows/ci.yml/badge.svg)](https://github.com/Rachel602144/warmthgrid/actions/workflows/ci.yml)

**Every blanket claimed exactly once.**

**Live app:** [main.dgy8cnciscfl7.amplifyapp.com](https://main.dgy8cnciscfl7.amplifyapp.com) · **Demo video:** [youtu.be/TAF0Id-P0Fo](https://youtu.be/TAF0Id-P0Fo)

### Judges: try it in one minute
1. Open the live app → **Create Account** (name, email, password, then the emailed code).
2. **Runs** tab → **Claim this run** → **I've picked them up** → **Delivered**. Watch that shelter's bar fill and the run turn green on the **Board** map.
3. **Proof** tab → fire 50 simultaneous claims at one bundle with WarmthGrid's conditional write, then with a naive read-then-write. Compare.
4. **Activity** tab shows every step, written in the same DynamoDB transaction as the change.

New accounts are volunteers. Coordinator actions (planning runs, editing a shelter's need, cancelling) need the `coordinators` Cognito group, so new accounts can't use them. They are covered by the integration tests below, and the code is in [`backend/src/services`](backend/src/services).

WarmthGrid helps a volunteer group running a winter blanket drive see what every collection point holds and what every shelter still needs. It plans deliveries with a written reason for each run, and guarantees that two volunteers can never claim the same run.

Serverless on AWS.

> The demo drive uses **sample data**. Area names are real Delhi neighbourhoods so distances are realistic. The shelters and collection points are fictional.

---

## The problem

Winter in north India is dangerous for people without a home, and volunteer blanket drives fill a real gap:
- Delhi's shelter board (DUSIB) runs about 197 permanent night shelters with room for roughly 7,092 people. Its Winter Action Plan 2026-27 adds tents for about 4,000 more, running 15 November to 15 March. ([Deccan Chronicle](https://www.deccanchronicle.com/amp/nation/in-other-news/delhi-govt-to-install-400-extra-winter-tents-for-homeless-2005115))
- The 2011 Census counted 46,724 homeless people in Delhi. ([DNA](https://www.dnaindia.com/delhi/report-speak-up-delhi-this-winter-govt-swings-into-action-to-provide-warmth-to-homeless-2571980/amp))
- The National Forum for Homeless Housing Rights counted 474 homeless deaths in Delhi between 15 November 2024 and 10 January 2025. ([IDR](https://idronline.org/article/urban/the-toll-of-coldwaves-on-urban-homeless-populations/)) Officials dispute how many of these deaths are caused by the cold. ([OneIndia](https://www.oneindia.com/india/106-deaths-in-delhi-in-january-due-to-cold-claims-ngo-officials-deny-3362754.html))
- Volunteer drives are organised by hand. Some recruit and brief volunteers through WhatsApp groups ([Bhumi on Give](https://give.do/fundraisers/spreading-warmth-with-blanket-distribution-drive-for-homeless-person-pl3v06ek)). Others spend days preparing and scouting stations, footpaths and flyovers before each distribution ([The Better India](https://thebetterindia.com/changemakers/blanket-donation-delhi-winter-relief-campaign-12877790)).

When a drive like that is coordinated over group chats and spreadsheets, three things go wrong:

1. **Double claims.** Two volunteers reply "I'll take it" a second apart, and both drive to the same pickup.
2. **Needs change mid-route.** A shelter gets blankets from elsewhere while a volunteer is already on the way. One place gets a surplus while another goes short.
3. **Drifting stock.** Coordinators promise blankets that were already promised to someone else.

All three are the same underlying problem: **concurrent updates to shared counts**. WarmthGrid solves it in the database, not in application code.

## What it does

| Who | Can |
|---|---|
| Coordinator | See live stock per collection point and need per shelter (blankets, jackets), and every run on a **live map**. Press **Plan deliveries** to get runs with a reason each. Create the runs. Edit a shelter's need. Cancel runs. Run the concurrency proof. |
| Volunteer | See open runs, **claim** one, mark it **picked up**, then **delivered**. Release a run. Accept a **redirect** when the original shelter no longer needs it. |
| Anyone | **Share open runs on WhatsApp**: one tap posts the open runs, with a claim link, to the group chat the drive already uses. WarmthGrid plugs into WhatsApp instead of asking volunteers to abandon it. |
| Everyone | See the board (read-only for volunteers), the activity log and the concurrency proof. Every log entry is written in the same transaction as the change it describes. The board counts **double claims blocked**: every claim rejected because someone else already held the run, i.e. a wasted trip that didn't happen. It's counted with an atomic DynamoDB `ADD` from real claims only (proof runs are excluded). |

## Architecture

```mermaid
flowchart LR
  U[Browser<br/>Next.js static site] -->|HTTPS| AMP[AWS Amplify Hosting]
  U -->|sign up / sign in| COG[Amazon Cognito<br/>user pool + coordinators group]
  U -->|Bearer ID token| APIGW[Amazon API Gateway<br/>HTTP API + JWT authorizer]
  APIGW --> L[AWS Lambda<br/>Node.js 22, TypeScript]
  L -->|Query, TransactWriteItems<br/>with conditions| DDB[(Amazon DynamoDB<br/>single table, on-demand, TTL)]
  L -->|JSON logs + EMF metrics| CW[Amazon CloudWatch<br/>logs, metrics, dashboard]
```

Everything except Amplify Hosting is defined in one AWS SAM template: [`backend/template.yaml`](backend/template.yaml).

| Service | Why it's there | If it fails |
|---|---|---|
| Amplify Hosting | Serves the static UI over a CDN | UI unavailable, data unaffected |
| Cognito | Sign-up, email verification, sign-in, `coordinators` group | Nobody can sign in. The API rejects every call (fails safe) |
| API Gateway (HTTP API) | Routes, CORS, throttling, **verifies the JWT before Lambda runs** | Client gets an error, nothing is written |
| Lambda | Allocation engine and every state change | Request fails, transaction never commits |
| DynamoDB | Source of truth. Conditional writes and transactions give the exactly-once guarantee | Transaction rejected as a whole. Client retries with the same idempotency key |
| CloudWatch | Structured logs, custom metrics (`ClaimSucceeded`, `ClaimRejected`, proof metrics), a dashboard | Lose visibility, not correctness |

**Deliberately not used:** Step Functions (a run has four states enforced by write conditions, an orchestrator adds latency and nothing else), EventBridge (claim holds expire lazily inside the condition, so nothing needs scheduling), SNS (no notifications in the MVP), Bedrock (allocation reasons are deterministic on purpose, so a coordinator can trust them).

## The hard part: exactly-once claims

### Claim = one conditional write
```
UpdateExpression:    SET status = CLAIMED, volunteerId = :me, holdExpiresAt = :now + 30 min
ConditionExpression: status = OPEN OR (status = CLAIMED AND holdExpiresAt < :now)
```
DynamoDB evaluates the condition atomically on the server. If 50 volunteers claim at the same instant, exactly one condition passes and the other 49 get `409 ALREADY_CLAIMED` naming who holds it. The second clause is **lazy hold expiry**: an abandoned claim becomes claimable again after 30 minutes with no scheduler or cron.

The typical bug is read-then-write: `if (task.status === 'OPEN') update(task)`. Between the read and the write, other requests read the same `OPEN`. The in-app **Proof** tab runs both versions against real DynamoDB. On the deployed stack, the naive version told all 50 simultaneous racers that they had won.

### Every state change is one transaction
| Action | Items written atomically |
|---|---|
| Create run | stock `available -= q` *if available ≥ q*, need `open -= q` *if open ≥ q*, task *if not exists*, audit entry |
| Claim | task *if OPEN or hold expired*, audit entry |
| Pick up | task *if CLAIMED by me and version unchanged*, stock `reserved -= q`, audit entry |
| Deliver | task *if PICKED_UP by me and version unchanged*, need `inbound -= q, delivered += q`, audit entry |
| Cancel | task *if OPEN or CLAIMED*, stock back to available, need back to open, audit entry |
| Redirect | task re-pointed, old shelter `inbound -= q`, new shelter `inbound += q` *if it still has room*, audit entry |

DynamoDB conditions can't do arithmetic, so each need stores a derived `open = requested − delivered − inbound` that every transaction keeps in step. A negative `open` means the shelter is over-supplied.

### Idempotency
Every mutating request from the UI carries an `Idempotency-Key`. The Lambda writes an idempotency record **inside the same transaction** with `attribute_not_exists(PK)`. A retry finds the record, DynamoDB cancels the whole transaction, and the stored response is returned. The change is never applied twice and the audit entry is never duplicated. Records expire after 24 hours via DynamoDB TTL.

Why not DynamoDB's built-in `ClientRequestToken`? It only lasts 10 minutes and requires byte-identical parameters. Ours contain fresh timestamps, so a retry would be rejected as a mismatch.

### Needs that change mid-route
When a coordinator lowers a shelter's need below what is already on the way:
1. The need is updated with optimistic locking (`version = :expected`).
2. Unclaimed runs to that shelter are cancelled, newest first, and their stock returns to the collection point.
3. Runs already claimed or picked up are flagged. The volunteer sees a redirect suggestion: the nearest shelter, most urgent first, that still needs the whole run. Accepting the redirect is one transaction that only succeeds if that shelter still has room.

### Allocation (explainable, greedy)
1. Every (shelter, item) with `open > 0` is a gap.
2. Gaps are served by urgency, then by the share of the request still unmet, then by absolute shortfall. Ties break on ids, so the output is deterministic.
3. Each gap takes stock from the nearest collection points first (haversine distance), split into runs of at most 30 so one volunteer can carry each.
4. Each run carries a reason, for example: *"Sample Shelter, Kashmere Gate still needs 40 of 70 blankets, urgency high. Sample Point, Dwarka covers the rest (22.1 km) after nearer points ran out. Skipped: Sample Point, Karol Bagh (4.5 km) has no blankets."*

Complexity is O(G log G + G·P log P) for G gaps and P points. The trade-off: greedy doesn't minimise total travel distance (min-cost flow would). It's instant at drive scale, deterministic, and every decision can be checked by a human. The plan is only a proposal. Committing it goes through the conditional transactions above, so a stale plan can never over-reserve.

## Data model (single table)

| PK | SK | Item |
|---|---|---|
| `DRIVE#demo` | `POINT#p1` | collection point (name, area, lat, lng) |
| `DRIVE#demo` | `STOCK#p1#blanket` | `available`, `reserved` |
| `DRIVE#demo` | `SHELTER#s1` | shelter (name, urgency, note, lat, lng) |
| `DRIVE#demo` | `NEED#s1#blanket` | `requested`, `inbound`, `delivered`, `open`, `version` |
| `DRIVE#demo` | `TASK#<id>` | run: status, point, shelter, item, qty, volunteer, hold, reason, flag, redirect, version |
| `DRIVE#demo#LOG` | `<iso time>#<rand>` | audit entry |
| `IDEM#<user>#<key>` | `IDEM` | idempotency record (TTL 24 h) |
| `PROOF#<run>` | `TASK#bundle` | concurrency-proof bundle (TTL 1 h) |

One `Query` on `DRIVE#demo` loads the whole board. Stock and needs are stored one item per (place, item type), so transactions on different item types never contend. **Trade-off:** one partition per drive caps that drive's write throughput (about 1,000 writes per second per partition). A city drive won't come close. At larger scale you would shard by region.

## API

All routes except `/health` require `Authorization: Bearer <Cognito ID token>`. Mutations accept `Idempotency-Key`.

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/health` | public | Liveness |
| GET | `/board` | any | Points, stock, shelters, needs, runs, caller's role |
| GET | `/activity` | any | Last 40 audit entries |
| POST | `/plan/preview` | coordinator | Proposed runs with reasons, plus unmet needs |
| POST | `/plan/commit` | coordinator | Create runs `{ proposals: [...] }` |
| POST | `/tasks/{id}/claim` | any | Claim a run |
| POST | `/tasks/{id}/release` | holder | Give a claimed run back |
| POST | `/tasks/{id}/pickup` | holder | Mark picked up |
| POST | `/tasks/{id}/deliver` | holder | Mark delivered |
| POST | `/tasks/{id}/redirect` | holder | Accept the redirect suggestion |
| POST | `/tasks/{id}/cancel` | coordinator | Cancel an open or claimed run |
| PUT | `/shelters/{id}/needs/{item}` | coordinator | Change a need `{ requested }` |
| POST | `/proof/race` | any | Concurrency proof `{ mode: "safe" \| "naive", attempts }`, in a throwaway partition |
| POST | `/seed` | coordinator | Reset and load the sample drive |

Errors are `{ "error": { "code", "message", "details" } }`. Conflicts are `409` with a specific code (`ALREADY_CLAIMED`, `NOT_YOUR_CLAIM`, `INVALID_STATE`, `REDIRECT_TARGET_FULL`, `NEED_CHANGED`, ...).

## Run it

Deployment guide (Windows, step by step): **[DEPLOY.md](DEPLOY.md)**. On Windows, `scripts/deploy.ps1` deploys everything in one command.

```bash
# backend
cd backend
npm install
npm run typecheck
npm run test:unit
# integration tests need a DynamoDB emulator. Use the single-threaded moto server (see Tests below):
#   pip install "moto[server,dynamodb]"
#   python test/serial_moto.py 5005
DYNAMODB_ENDPOINT=http://localhost:5005 npm test
sam build && sam deploy --guided

# frontend
cd frontend
npm install
cp .env.example .env.local   # fill in values from the sam deploy outputs
npm run dev                   # or: npm run build  -> static site in out/
```

## Tests

GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs on every push. It typechecks both apps, lints the SAM template, starts a DynamoDB emulator, runs all backend tests and builds the static site.

- `backend/test/allocation.test.ts`: 11 unit tests. They cover priority order, nearest-first, explanations, splitting, determinism, and a 200-board randomised check that allocation never exceeds stock or need.
- `backend/test/integration.test.ts`: 17 tests against a DynamoDB-compatible endpoint. They cover 50 concurrent claims with exactly one winner, 20 concurrent commits that never oversell, idempotent replay, key reuse rejected, the full lifecycle, holder-only actions, hold expiry and takeover, cancel restoring stock, need reduction cancelling and redirecting atomically, and the concurrency proof.

The integration tests run against [moto](https://github.com/getmoto/moto)'s DynamoDB emulator, started one request at a time by [`backend/test/serial_moto.py`](backend/test/serial_moto.py). We found that moto's default multi-threaded server does not apply concurrent conditional writes atomically: in 2 of 6 local 50-way races it let two claims succeed and recorded only one version bump. Real DynamoDB never does that. Serialising requests gives the tests a valid ordering of concurrent requests, so they check our conditions and transactions, not the emulator's thread safety. Behaviour under real concurrency is shown by the in-app proof against real DynamoDB: on the deployed stack, 1 of 50 simultaneous claims succeeded, while the naive read-then-write version told all 50 racers they had won.

## Limitations

- Distances are straight-line (haversine), not road distance, and the map draws runs as straight lines.
- Polling every 5 seconds, not push. Fine at drive scale, and simpler than WebSockets.
- One drive per deployment (`DRIVE_ID`). Multi-drive support is a key-prefix change, not a redesign.
- Coordinators are promoted with one AWS CLI command. There is no admin UI.
- A volunteer can hold several runs at once.
- Greedy allocation, not globally optimal (see above).
- No offline mode for volunteers with poor signal.

## Future scope

Shelter staff update their own needs through a one-time link. Road distances via Amazon Location Service. Push updates. Photo proof of delivery to S3. Multiple drives and organisations.

## AI tools disclosure

This project was built during the hackathon with help from **Claude (Anthropic)** as an AI coding assistant, for architecture, code generation, tests and documentation. The author deployed it on her own AWS account and tested it live, including the concurrency proof on real DynamoDB.

## Credits and licences

- [Next.js](https://nextjs.org) (MIT), [React](https://react.dev) (MIT), [Tailwind CSS](https://tailwindcss.com) (MIT)
- [AWS Amplify JS and Amplify UI](https://github.com/aws-amplify) (Apache-2.0)
- [AWS SDK for JavaScript v3](https://github.com/aws/aws-sdk-js-v3) (Apache-2.0), [AWS SAM](https://github.com/aws/serverless-application-model) (Apache-2.0)
- [Lucide icons](https://lucide.dev) (ISC), [Geist font](https://vercel.com/font) (SIL OFL 1.1)
- [Leaflet](https://leafletjs.com) (BSD-2-Clause), [React Leaflet](https://react-leaflet.js.org) (Hippocratic License 2.1)
- Map tiles © [CARTO](https://carto.com/attributions), map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL)
- [Vitest](https://vitest.dev) (MIT), [esbuild](https://esbuild.github.io) (MIT), [moto](https://github.com/getmoto/moto) (Apache-2.0, test emulator only)

Project licence: MIT, see [LICENSE](LICENSE).
