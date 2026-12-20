# WarmthGrid: submission writeup and demo script

## Writeup (paste into the submission form, edit the bracketed parts)

**WarmthGrid: every blanket claimed exactly once**

**Problem.** Winter in north India is dangerous for people without a home. Delhi's shelter board runs about 197 permanent night shelters with room for roughly 7,092 people, and its 2026-27 Winter Action Plan adds tents for about 4,000 more. The 2011 Census counted 46,724 homeless people in Delhi. A homeless-rights forum counted 474 homeless deaths in Delhi between mid-November 2024 and early January 2025, though officials dispute how many were caused by the cold. Volunteer blanket drives fill part of the gap, and they are organised by hand. Some recruit volunteers through WhatsApp groups, others spend days scouting before each distribution. When coordination runs on chats and spreadsheets, two volunteers reply "I'll take it" to the same pickup, a shelter's need changes while someone is on the way, and nobody knows the true stock. Each mistake is a wasted trip and a shelter left short on a cold night. (Sources are in the README.)

**Who it's for.** The coordinator of a student or city volunteer group running a December blanket drive, and the volunteers doing the runs on their phones.

**What it does.**
- A live board of stock at each collection point and need at each shelter.
- **Plan deliveries:** urgent shelters first, nearest stock first. Every run has a plain-English reason, such as which point was chosen, how far, and which closer points were skipped and why.
- Volunteers claim a run, pick it up and deliver it. **Only one volunteer can ever hold a run**, even if many tap at the same instant.
- If a shelter needs fewer items mid-route, unclaimed runs are cancelled and stock returns to the point. Volunteers already on the road get a one-tap redirect to the nearest shelter that still has room.
- A live map of collection points, shelters and every run, coloured by status.
- **Share open runs on WhatsApp**: one tap posts open runs and a claim link to the group the drive already uses.
- A **double claims blocked** counter, measured from real claims: each one is a wasted trip that didn't happen.
- An activity log that can't disagree with the data.
- A first-visit guide, and every screen is open to new users (the board is read-only for volunteers), so someone outside the team can explore the product without help.

**How it's built.** Next.js static site on **AWS Amplify Hosting**. Sign-in with **Amazon Cognito**. **Amazon API Gateway** (HTTP API) checks the Cognito token before any code runs. One TypeScript **AWS Lambda** holds the allocation engine and every state change. **Amazon DynamoDB** (single-table, on-demand) is the source of truth. **Amazon CloudWatch** holds structured logs, custom claim metrics and a dashboard. Everything except hosting is one **AWS SAM** template.

**Where AWS does the hard part.** The core guarantee comes from DynamoDB itself. A claim is a conditional write (`status = OPEN`), so concurrent claims cannot both succeed. Every state change is a `TransactWriteItems`: stock, shelter need, the run and the audit entry change together or not at all. Idempotency records are written inside the same transaction, so a retried request is never applied twice. Claim holds expire inside the write condition, so no scheduler is needed.

**Hardest challenge.** Keeping counts correct under concurrency without locks. DynamoDB conditions can't do arithmetic, so each need stores a derived `open` value that every transaction keeps in step. Over-supply mid-route is handled in three atomic steps: optimistic-locked need update, cancel unclaimed runs, flag in-flight runs with a redirect.

**How we know it works.** GitHub Actions runs every test on every push. 28 automated tests: 11 allocation unit tests, including 200 randomised boards that check stock is never exceeded, and 17 integration tests, including 50 concurrent claims with exactly one winner and 20 concurrent plan commits that never oversell. The app has a **Proof** tab that fires 50 simultaneous claims at real DynamoDB. On the deployed stack, exactly 1 of 50 simultaneous claims succeeded. The naive read-then-write version told all 50 racers they had won. While testing we also found that the moto DynamoDB emulator's threaded server lets two conditional writes both succeed, so CI runs it one request at a time and the real-concurrency claim rests on real DynamoDB.

**Limitations.** Straight-line distances, polling instead of push, one drive per deployment, coordinators promoted by CLI, greedy allocation that isn't globally distance-optimal. The demo drive uses fictional sample shelters and points.

**AI tools used.** Claude (Anthropic) as a coding assistant for architecture, code, tests and docs. All code was run and tested during the event.

**Links.** Repo: [GitHub URL] · Live app: [Amplify URL] · Video: [YouTube URL]

---

## Demo script (target 2:45, hard limit under 3:00)

Before recording:
- Two browser windows side by side: **left** = coordinator account, **right** = a private window with a volunteer account.
- Reset the sample drive (Board → Reset). Close every other tab. Zoom the browser to 110%.
- A second screen or tab ready: **AWS console** with the CloudWatch dashboard (`DashboardUrl`), the DynamoDB table (Explore items) and the Lambda function page.
- Record at 1080p with OBS or the Windows Game Bar (Win+Alt+R). Record each section separately, then cut them together. Retakes are cheap.

| Time | Screen | Say (roughly) | Do |
|---|---|---|---|
| 0:00–0:15 | Landing page | "Delhi's shelters have room for about 7,000 people, but the 2011 Census counted over 46,000 homeless. Volunteer blanket drives fill the gap, coordinated by hand. Two people say 'I'll take it' for the same pickup, needs change mid-route, nobody knows the real stock." (If you got a real organiser's quote, use it here instead.) | Slow scroll over the three problem cards |
| 0:15–0:30 | Landing hero → Board | "WarmthGrid is a coordination board for that drive. One rule: every blanket is claimed exactly once." | Click Open the app. Board loads (already signed in) |
| 0:30–0:55 | Board | "The coordinator sees stock at each collection point and what each shelter still needs. Plan deliveries puts the most urgent shelters first and the nearest stock first, and writes down why for every run." | Click **Plan deliveries**. Hover one reason, read half of it aloud ("Karol Bagh was skipped, no blankets"). Click **Create runs** |
| 0:55–1:20 | Split screen: both windows on Runs | "Now two volunteers tap Claim on the same run at the same instant." | Click Claim in both windows together. Left: "It's yours". Right: "Already claimed by Rachel" |
| 1:20–1:40 | Volunteer window | "The winner picks up and delivers, and the shelter's count updates in the same transaction." | Picked up, then Delivered. Cut to Board: green bar grew |
| 1:40–2:00 | Board + volunteer | "Needs change mid-route. This shelter just got blankets from elsewhere." | Lower a shelter need to 0 where a run is picked up. Volunteer window shows the redirect banner. Click **Take them to … instead** |
| 2:00–2:25 | Proof tab | "Is that real? Lambda fires 50 simultaneous claims at real DynamoDB. With a conditional write: one winner. With the read-then-write most apps use: [N] people told 'it's yours'." | Click both buttons. Pause on the red grid |
| 2:25–2:45 | AWS console | "Under the hood: Amplify hosts the site, Cognito signs people in, API Gateway checks the token, one Lambda, and DynamoDB transactions make the guarantee. Here are the claim metrics in CloudWatch, and the items in DynamoDB." | CloudWatch dashboard (proof bars), then DynamoDB Explore items (TASK# and NEED# rows), 4 seconds each |
| 2:45–2:55 | Back to Board | "WarmthGrid: every blanket claimed exactly once. Built on AWS for Winter Hacks." | End on the Board |

Upload: YouTube → Visibility **Unlisted** → open the link in a private window while signed out to confirm it plays.

### If something breaks during recording
- 401 errors: sign out and back in (token refresh).
- Board empty: Board → Load sample drive.
- Board and Proof tabs missing: you're not in the coordinators group yet (DEPLOY.md step 6), or you didn't sign out and back in after being added.
