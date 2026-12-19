# Deploying WarmthGrid (Windows, PowerShell)

Time needed: about 40 minutes the first time. Every command is for **PowerShell**.
Region used throughout: **ap-south-1 (Mumbai)**.

Never paste AWS keys into code, chat or Git. They live only in `aws configure` on your machine.

---

## Fast path (recommended): one script

Once the tools (step 0) and `aws configure` (step 1) are done, open PowerShell **in the `warmthgrid` folder** (the one with README.md) and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1
```

The script builds, tests and deploys the backend, builds the site, deploys it to Amplify Hosting, and prints your live URL (also saved to `deploy-outputs.txt`). It takes 10 to 15 minutes the first time and is safe to re-run after any change.

Then:
1. Open the live URL → **Open the app** → **Create Account** → enter the emailed code.
2. `powershell -ExecutionPolicy Bypass -File .\scripts\make-coordinator.ps1 -Email you@example.com`
3. Sign out and back in → **Board** → **Load sample drive**.
4. Push the code to GitHub (step 2 below), then run the checks in step 7.

If the script stops, it prints which step failed. Paste that error to Claude. The manual steps below do the same thing by hand.

---

## 0. Tools (skip what you already have)

Check what's installed:

```powershell
node -v; git --version; aws --version; sam --version
```

Install anything missing:
- Node.js 22 LTS: https://nodejs.org
- Git: https://git-scm.com/download/win
- AWS CLI v2: https://awscli.amazonaws.com/AWSCLIV2.msi
- AWS SAM CLI: https://github.com/aws/aws-sam-cli/releases/latest/download/AWS_SAM_CLI_64_PY3.msi

Close and reopen PowerShell after installing.

## 1. AWS credentials and a budget alert

1. In the AWS console, open **IAM → Users → Create user**. Name it `warmthgrid-deployer` and attach `AdministratorAccess` (hackathon only, delete the user afterwards). Open the user, go to **Security credentials → Create access key → Command Line Interface**.
2. Run:
   ```powershell
   aws configure
   ```
   Enter the key ID and secret, region `ap-south-1`, output `json`.
3. Check it works:
   ```powershell
   aws sts get-caller-identity
   ```
4. **Budget alert** (protects you from surprise bills). Go to **Billing → Budgets → Create budget → Use a template → Zero spend budget** (or a monthly budget of $5) and enter your email.

## 2. Put the code in a new public GitHub repo

```powershell
cd path\to\warmthgrid
git init
git add .
git commit -m "WarmthGrid: winter blanket-drive coordination on AWS"
```
On GitHub, create a **public** repo named `warmthgrid` with no README, then:
```powershell
git branch -M main
git remote add origin https://github.com/<your-username>/warmthgrid.git
git push -u origin main
```

## 3. Deploy the backend (SAM)

```powershell
cd backend
npm install
npm run typecheck
npm run test:unit
sam build
sam deploy --guided
```

Answers for `sam deploy --guided`:

| Prompt | Answer |
|---|---|
| Stack Name | `warmthgrid` |
| AWS Region | `ap-south-1` |
| Parameter HoldMinutes | press Enter (30) |
| Confirm changes before deploy | `y` |
| Allow SAM CLI IAM role creation | `y` |
| Disable rollback | `n` |
| ApiFunction has no authentication. Is this okay? | `y` (only `/health` is public, every other route uses the Cognito authorizer) |
| Save arguments to configuration file | `y` |
| SAM configuration file / environment | press Enter twice |
| Deploy this changeset? | `y` |

When it finishes, it prints **Outputs**. Copy them somewhere: `ApiUrl`, `UserPoolId`, `UserPoolClientId`, `DashboardUrl`.

Smoke test:
```powershell
curl.exe <ApiUrl>/health
curl.exe <ApiUrl>/board
```
The first should return `{"ok":true,...}`. The second should return `{"message":"Unauthorized"}`. That's the JWT authorizer working.

If `sam build` complains about esbuild, run `npm install` inside `backend` again and retry.

## 4. Build the frontend

```powershell
cd ..\frontend
npm install
copy .env.example .env.local
notepad .env.local
```
Paste your values from step 3:
```
NEXT_PUBLIC_API_URL=<ApiUrl, no trailing slash>
NEXT_PUBLIC_USER_POOL_ID=<UserPoolId>
NEXT_PUBLIC_USER_POOL_CLIENT_ID=<UserPoolClientId>
NEXT_PUBLIC_AWS_REGION=ap-south-1
```
These four values are public identifiers, not secrets. `.env.local` is still git-ignored.

Optional local check: `npm run dev`, then open http://localhost:3000.

Build the static site:
```powershell
npm run build
```

## 5. Host it on AWS Amplify

Don't zip with `Compress-Archive`. On Windows PowerShell 5.1 it writes backslashes into zip paths, which breaks the site's nested files once hosted. Either run `scripts\deploy.ps1` (it zips correctly and deploys), or drag the **`frontend\out` folder itself** into Amplify:

1. AWS console → **AWS Amplify** → region **Mumbai** → **Create new app** → **Deploy without Git**.
2. App name `warmthgrid`, branch name `main`.
3. Drag in the `frontend\out` folder → **Save and deploy**.
4. Open the `https://main.xxxxx.amplifyapp.com` URL. This is your live link for the submission.

To redeploy after a change, rebuild and re-run the script, or click **Deploy updates** in Amplify and drop the `out` folder in again.

## 6. Make yourself coordinator

1. Open your Amplify URL → **Open the app** → **Create Account**. Enter your name, email and a password, then the verification code from your email.
2. In PowerShell:
   ```powershell
   aws cognito-idp admin-add-user-to-group --user-pool-id <UserPoolId> --username <your-email> --group-name coordinators --region ap-south-1
   ```
3. In the app, **Sign out** and sign back in. Board and Proof tabs appear.
4. On the Board, press **Load sample drive**.

## 7. End-to-end check (do this before recording)

1. **Board → Plan deliveries.** Read the reasons, then press **Create N runs**. Stock moves to "reserved".
2. Open a **private window** and create a second account (a second email). That's your volunteer.
3. Put both windows side by side on **Runs**. Press **Claim this run** on the same run in both windows at the same moment. One gets "It's yours", the other gets "Already claimed by ...".
4. Volunteer: **I've picked them up**, then **Delivered**. Watch the shelter's green bar grow on the Board.
5. Volunteer claims and picks up another run. Coordinator lowers that shelter's need to 0. The volunteer sees the **redirect** banner. Accept it.
6. **Proof** tab: run both buttons. Safe shows 1 winner. Naive shows several.
7. **Activity** tab shows every step.
8. Open `DashboardUrl` from step 3. Claims and proof metrics appear within 1 to 3 minutes.

If anything fails, look at the logs: CloudWatch → Log groups → `/aws/lambda/warmthgrid-ApiFunction-...`. Every request logs one JSON line with method, path, status and duration.

## Optional: deploy from GitHub instead of a zip

`amplify.yml` at the repo root supports a Git-connected Amplify app (monorepo, app root `frontend`). Add the four `NEXT_PUBLIC_*` variables under **Hosting → Environment variables**. If the build fails with `required-server-files.json`, Amplify treated the app as server-rendered. Fix it with:
```powershell
aws amplify update-app --app-id <appId> --platform WEB --region ap-south-1
```
then redeploy.

## Tear down after judging

```powershell
cd backend
sam delete --stack-name warmthgrid --region ap-south-1
```
Then delete the Amplify app in the console and the `warmthgrid-deployer` IAM user.
