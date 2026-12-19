<#
  WarmthGrid: one-command deploy for Windows PowerShell 5.1+.

  Run from the warmthgrid folder (the one containing README.md):
      powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1

  Needs: Node.js 20+, AWS CLI v2, AWS SAM CLI, and `aws configure` already done.
  What it does:
    1. Checks tools and AWS credentials
    2. Backend: install, typecheck, unit tests, sam build, sam deploy (Cognito, API Gateway, Lambda, DynamoDB, CloudWatch)
    3. Reads the stack outputs and smoke-tests /health
    4. Frontend: writes .env.local, installs, builds the static site
    5. Zips the site (forward-slash paths) and deploys it to AWS Amplify Hosting (manual deploy, no Git needed)
  Safe to re-run: it updates the existing stack and the existing Amplify app.
#>
param(
  [string]$Region = 'ap-south-1',
  [string]$StackName = 'warmthgrid',
  [string]$AppName = 'warmthgrid',
  [string]$Branch = 'main'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is very slow with the progress bar on PS 5.1
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root = Split-Path -Parent $PSScriptRoot
$Backend = Join-Path $Root 'backend'
$Frontend = Join-Path $Root 'frontend'

function Step([string]$n, [string]$text) {
  Write-Host ''
  Write-Host "[$n] $text" -ForegroundColor Cyan
}

function Assert-Ok([string]$what) {
  if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE). Scroll up for the real error, then paste it to Claude." }
}

function Text([object]$value) {
  return (($value | Out-String).Trim())
}

# ---------------------------------------------------------------- 1. checks
Step '1/6' 'Checking tools and AWS credentials'
foreach ($tool in @('node', 'npm.cmd', 'aws', 'sam')) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool is not installed or not on PATH. Install it, open a NEW PowerShell window, and run this script again." }
}
if (-not (Test-Path (Join-Path $Backend 'template.yaml'))) { throw "Run this from the warmthgrid folder (the one with README.md). Current script root: $Root" }

$identity = aws sts get-caller-identity --output json
if ($LASTEXITCODE -ne 0) { throw 'AWS credentials are not set up. Run `aws configure` first (region ap-south-1, output json).' }
$account = (Text $identity | ConvertFrom-Json).Account
Write-Host "AWS account $account, region $Region" -ForegroundColor Green

# ---------------------------------------------------------------- 2. backend
Step '2/6' 'Backend: install, typecheck, unit tests, build, deploy (5-10 minutes the first time)'
Push-Location $Backend
try {
  npm.cmd ci --no-audit --no-fund
  Assert-Ok 'npm ci (backend)'
  npm.cmd run typecheck
  Assert-Ok 'Backend typecheck'
  npm.cmd run test:unit
  Assert-Ok 'Backend unit tests'
  sam build
  Assert-Ok 'sam build'
  sam deploy --stack-name $StackName --region $Region --resolve-s3 --capabilities CAPABILITY_IAM --no-confirm-changeset --no-fail-on-empty-changeset
  Assert-Ok 'sam deploy'
} finally {
  Pop-Location
}

# ---------------------------------------------------------------- 3. outputs
Step '3/6' 'Reading stack outputs and checking the API'
$outputsJson = aws cloudformation describe-stacks --stack-name $StackName --region $Region --query 'Stacks[0].Outputs' --output json
Assert-Ok 'describe-stacks'
$out = @{}
foreach ($o in (Text $outputsJson | ConvertFrom-Json)) { $out[$o.OutputKey] = $o.OutputValue }
foreach ($k in @('ApiUrl', 'UserPoolId', 'UserPoolClientId', 'DashboardUrl')) {
  if (-not $out[$k]) { throw "Stack output $k is missing. Check the CloudFormation console for stack '$StackName'." }
}
$health = Invoke-RestMethod -Uri ($out['ApiUrl'] + '/health') -Method Get
if (-not $health.ok) { throw 'API /health did not return ok.' }
Write-Host "API is up: $($out['ApiUrl'])" -ForegroundColor Green

# ---------------------------------------------------------------- 4. frontend
Step '4/6' 'Frontend: install and build the static site'
$envText = "NEXT_PUBLIC_API_URL=$($out['ApiUrl'])`nNEXT_PUBLIC_USER_POOL_ID=$($out['UserPoolId'])`nNEXT_PUBLIC_USER_POOL_CLIENT_ID=$($out['UserPoolClientId'])`nNEXT_PUBLIC_AWS_REGION=$Region`n"
[System.IO.File]::WriteAllText((Join-Path $Frontend '.env.local'), $envText)   # UTF-8 without BOM
$env:NEXT_PUBLIC_API_URL = $out['ApiUrl']
$env:NEXT_PUBLIC_USER_POOL_ID = $out['UserPoolId']
$env:NEXT_PUBLIC_USER_POOL_CLIENT_ID = $out['UserPoolClientId']
$env:NEXT_PUBLIC_AWS_REGION = $Region
$env:NEXT_TELEMETRY_DISABLED = '1'
Push-Location $Frontend
try {
  npm.cmd ci --no-audit --no-fund
  Assert-Ok 'npm ci (frontend)'
  npm.cmd run build
  Assert-Ok 'Frontend build'
} finally {
  Pop-Location
}

# ---------------------------------------------------------------- 5. zip
# Compress-Archive on Windows PowerShell 5.1 writes backslashes into zip paths, which breaks
# nested files once hosted. Build the zip entry by entry with forward slashes instead.
Step '5/6' 'Zipping the site'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$outDir = (Resolve-Path (Join-Path $Frontend 'out')).Path
$zipPath = Join-Path $Root 'warmthgrid-site.zip'
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
$zip = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($f in (Get-ChildItem -Path $outDir -Recurse -File)) {
    $rel = $f.FullName.Substring($outDir.Length).TrimStart([char[]]@('\', '/')).Replace('\', '/')
    [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f.FullName, $rel)
  }
} finally {
  $zip.Dispose()
}
Write-Host "Zip ready: $zipPath ($([math]::Round((Get-Item $zipPath).Length / 1MB, 2)) MB)" -ForegroundColor Green

# ---------------------------------------------------------------- 6. amplify
Step '6/6' 'Deploying to AWS Amplify Hosting'
$appId = Text (aws amplify list-apps --region $Region --query "apps[?name=='$AppName'].appId | [0]" --output text)
Assert-Ok 'amplify list-apps'
if (-not $appId -or $appId -eq 'None') {
  $created = aws amplify create-app --name $AppName --platform WEB --region $Region --output json
  Assert-Ok 'amplify create-app'
  $appId = (Text $created | ConvertFrom-Json).app.appId
  Write-Host "Created Amplify app $appId"
} else {
  Write-Host "Using existing Amplify app $appId"
}
$domain = Text (aws amplify get-app --app-id $appId --region $Region --query 'app.defaultDomain' --output text)
Assert-Ok 'amplify get-app'

$existingBranch = Text (aws amplify list-branches --app-id $appId --region $Region --query "branches[?branchName=='$Branch'].branchName | [0]" --output text)
Assert-Ok 'amplify list-branches'
if (-not $existingBranch -or $existingBranch -eq 'None') {
  aws amplify create-branch --app-id $appId --branch-name $Branch --region $Region --output json | Out-Null
  Assert-Ok 'amplify create-branch'
}

$deployment = Text (aws amplify create-deployment --app-id $appId --branch-name $Branch --region $Region --output json) | ConvertFrom-Json
Assert-Ok 'amplify create-deployment'
$jobId = [string]$deployment.jobId
$uploadUrl = [string]$deployment.zipUploadUrl
Invoke-WebRequest -Uri $uploadUrl -Method Put -InFile $zipPath -ContentType 'application/x-zip-compressed' -UseBasicParsing | Out-Null
aws amplify start-deployment --app-id $appId --branch-name $Branch --job-id $jobId --region $Region --output json | Out-Null
Assert-Ok 'amplify start-deployment'

$status = 'PENDING'
for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Seconds 5
  $status = Text (aws amplify get-job --app-id $appId --branch-name $Branch --job-id $jobId --region $Region --query 'job.summary.status' --output text)
  Write-Host "  Amplify job $jobId : $status"
  if (@('SUCCEED', 'FAILED', 'CANCELLED') -contains $status) { break }
}
if ($status -ne 'SUCCEED') { throw "Amplify deployment ended with status $status. Open the Amplify console, app '$AppName', to see why." }

$siteUrl = "https://$Branch.$domain"
$summary = @"
WarmthGrid deployed
Live app:         $siteUrl
API:              $($out['ApiUrl'])
User pool:        $($out['UserPoolId'])
CloudWatch:       $($out['DashboardUrl'])
Amplify app id:   $appId
"@
[System.IO.File]::WriteAllText((Join-Path $Root 'deploy-outputs.txt'), $summary)

Write-Host ''
Write-Host $summary -ForegroundColor Green
Write-Host 'Next:' -ForegroundColor Cyan
Write-Host "  1. Open $siteUrl, click Open the app, Create Account, enter the emailed code."
Write-Host '  2. Make yourself coordinator:'
Write-Host '       powershell -ExecutionPolicy Bypass -File .\scripts\make-coordinator.ps1 -Email you@example.com'
Write-Host '  3. Sign out and back in, then Board -> Load sample drive.'
Write-Host '(These details are saved in deploy-outputs.txt.)'
