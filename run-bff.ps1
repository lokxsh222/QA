#Requires -Version 5.1
# Run the QA BFF (QA-Agent-Backend) in the foreground, replacing anything listening on the BFF port.
# Use this if the BFF is not the process you expect (a stale process is still on :8080).

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$port = 8080
if ($env:BACKEND_PORT) { $port = [int][Environment]::GetEnvironmentVariable("BACKEND_PORT", "Process") }

function Stop-Listeners {
  param([int] $Port)
  if ($Port -lt 1) { return }
  $old = $ErrorActionPreference
  $ErrorActionPreference = "SilentlyContinue"
  $seen = [System.Collections.Generic.HashSet[int]]::new()
  try { Get-NetTCPConnection -LocalPort $Port -State Listen | ForEach-Object { [void]$seen.Add($_.OwningProcess) } } catch { }
  if ($seen.Count -eq 0) {
    & netstat -ano 2>$null | ForEach-Object {
      if ($_ -notmatch "LISTENING") { return }
      $p = if ($_ -match "LISTENING\s+(\d+)\s*$") { [int]$Matches[1] } else { 0 }
      if ($p -le 0) { return }
      $f = $_ -split "\s+"
      if ($f.Count -lt 2) { return }
      $lp = if ($f[1] -match ":(\d+)$") { [int]$Matches[1] } else { 0 }
      if ($lp -ne $Port) { return }
      [void]$seen.Add($p)
    }
  }
  foreach ($procId in $seen) {
    if ($procId -le 0) { continue }
    Write-Host "[run-bff] Stopping pid $procId (was listening on :$Port)"
    Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
  }
  if ($seen.Count -gt 0) { Start-Sleep -Seconds 1 }
  $ErrorActionPreference = $old
}

Stop-Listeners -Port $port
$pyc = Join-Path $root "app\__pycache__"
if (Test-Path $pyc) { Remove-Item -Recurse -Force $pyc -ErrorAction SilentlyContinue }
$py = Join-Path $root ".venv\Scripts\python.exe"
if (-not (Test-Path -LiteralPath $py)) { throw "Missing venv: $py (run: pip install -e '.[dev]' in QA-Agent-Backend)" }
$env:PYTHONDONTWRITEBYTECODE = "1"
Set-Location -LiteralPath $root
Write-Host "[run-bff] Starting on :$port  (uvicorn with --factory)"
# Jira login: http://127.0.0.1:$port/api/qa/jira/login
& $py -m uvicorn "app.main:create_app" --factory --host 0.0.0.0 --port $port
