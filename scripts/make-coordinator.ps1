<#
  Adds an existing WarmthGrid user to the Cognito "coordinators" group.
  The user must have signed up in the app first.

  Run from the warmthgrid folder:
      powershell -ExecutionPolicy Bypass -File .\scripts\make-coordinator.ps1 -Email you@example.com

  Afterwards, sign out of the app and sign back in so the new role is in your token.
#>
param(
  [Parameter(Mandatory = $true)][string]$Email,
  [string]$Region = 'ap-south-1',
  [string]$StackName = 'warmthgrid'
)

$ErrorActionPreference = 'Stop'

$poolId = ((aws cloudformation describe-stacks --stack-name $StackName --region $Region --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue | [0]" --output text) | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or -not $poolId -or $poolId -eq 'None') { throw "Could not read UserPoolId from stack '$StackName'. Did deploy.ps1 finish?" }

aws cognito-idp admin-add-user-to-group --user-pool-id $poolId --username $Email --group-name coordinators --region $Region
if ($LASTEXITCODE -ne 0) {
  Write-Host ''
  Write-Host 'That did not work. Do it in the console instead (1 minute):' -ForegroundColor Yellow
  Write-Host "  AWS console -> Cognito -> User pools -> $StackName-users -> Groups -> coordinators -> Add user to group -> pick your email."
  exit 1
}

Write-Host "$Email is now a coordinator. Sign out of the app and sign back in." -ForegroundColor Green
