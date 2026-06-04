# Verify public QA gateway serves the SPA (PowerShell).
# Usage: .\scripts\verify-aks-live.ps1 [-BaseUrl https://az-qa-aks.phtn.ai]
param(
    [string]$BaseUrl = 'https://az-qa-aks.phtn.ai'
)

$url = "$($BaseUrl.TrimEnd('/'))/qa-agent-frontend/frontend/"
$body = (curl.exe -sSL $url)
if ($body -match 'Welcome to nginx') {
    Write-Error "FAIL ${url}: stock nginx page (wait for Jenkins/GitOps or run aks-rollout)"
    exit 1
}
if ($body -match 'PHTN.ai QA|id="root"') {
    Write-Host "OK   $url -> SPA index.html ($($body.Length) bytes)"
    exit 0
}
Write-Error "FAIL ${url}: missing SPA markers"
exit 1
