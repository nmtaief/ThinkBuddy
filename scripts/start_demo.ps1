<#
.SYNOPSIS
  Start the ThinkBuddy demo stack (docker compose) + ngrok tunnel to the gateway.

.DESCRIPTION
  1. docker compose up -d (postgres, redis, qdrant, core, gateway, workers)
  2. Wait until gateway /healthz answers on http://127.0.0.1:8000/healthz
  3. Start ngrok http 8000 (only if not already running)
  4. Print the public URL. If it differs from BACKEND_GATEWAY_URL in .env,
     remind you to update Vercel env BACKEND_GATEWAY_URL=<url> and redeploy.
  5. Print the live site URL and demo-login reminder.

.NOTES
  - Requires: Docker Desktop running, ngrok installed + authenticated (`ngrok config check`).
  - Secrets stay in .env only; this script never prints values.
  - Stop with: ngrok quit  (and optionally: docker compose stop)
#>
[CmdletBinding()]
param(
  [switch]$SkipCompose,
  [switch]$SkipNgrok,
  [int]$GatewayPort = 8000,
  [int]$HealthTimeoutSec = 180
)

$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

function Test-GatewayHealth {
  try {
    $r = Invoke-RestMethod -Uri "http://127.0.0.1:$GatewayPort/healthz" -TimeoutSec 5
    return $r.status -eq "ok"
  } catch {
    return $false
  }
}

if (-not $SkipCompose) {
  Write-Host "==> Starting compose stack (postgres, redis, qdrant, core, gateway, workers)..."
  docker compose up -d postgres redis qdrant core gateway workers | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "docker compose up failed ($LASTEXITCODE)" }
}

Write-Host "==> Waiting for gateway /healthz on port $GatewayPort (up to ${HealthTimeoutSec}s)..."
$deadline = (Get-Date).AddSeconds($HealthTimeoutSec)
while ((Get-Date) -lt $deadline) {
  if (Test-GatewayHealth) { break }
  Start-Sleep -Seconds 3
}
if (-not (Test-GatewayHealth)) {
  throw "Gateway did not become healthy in time. Check: docker compose ps; docker logs thinkbuddy-core --tail 30; docker logs thinkbuddy-gateway --tail 30"
}
Write-Host "    Gateway healthy."

$publicUrl = $null
if (-not $SkipNgrok) {
  $existing = $null
  try { $existing = Invoke-RestMethod -Uri "http://127.0.0.1:4040/api/tunnels" -TimeoutSec 3 } catch {}
  if (-not $existing -or -not $existing.tunnels) {
    Write-Host "==> Starting ngrok tunnel to localhost:$GatewayPort ..."
    Start-Process -FilePath "ngrok" -ArgumentList @("http", "$GatewayPort") -WindowStyle Minimized
    Start-Sleep -Seconds 6
    try { $existing = Invoke-RestMethod -Uri "http://127.0.0.1:4040/api/tunnels" -TimeoutSec 5 } catch {}
  }
  if ($existing) {
    $tunnel = $existing.tunnels | Where-Object { $_.public_url -like "https://*" } | Select-Object -First 1
    if ($tunnel) { $publicUrl = $tunnel.public_url }
  }
}

if ($publicUrl) {
  Write-Host ""
  Write-Host "==> Public gateway URL: $publicUrl"
  $envLine = Get-Content .env -ErrorAction SilentlyContinue |
    Where-Object { $_ -match '^BACKEND_GATEWAY_URL=' } | Select-Object -First 1
  $localGw = if ($envLine) { ($envLine -split '=', 2)[1].Trim().Trim('"') } else { "" }
  $vercelFile = Join-Path (Get-Location) "web\.vercel\project.json"
  if ($localGw -and $localGw -ne $publicUrl) {
    Write-Host "    NOTE: .env BACKEND_GATEWAY_URL ($localGw) differs from the tunnel URL."
  }
  if (Test-Path $vercelFile) {
    Write-Host "    Check Vercel BACKEND_GATEWAY_URL matches this URL; if it changed:"
    Write-Host "      cd web; npx vercel env ls production   # verify current value (hidden)"
    Write-Host "      (remove + re-add BACKEND_GATEWAY_URL with the URL above, then redeploy production)"
    Write-Host "    Only update it when the URL actually changed."
  }
} else {
  Write-Host "==> ngrok tunnel URL unavailable (skipped or failed to start). Gateway is local only."
}

Write-Host ""
Write-Host "==> Live site: https://thinkbuddy-web.vercel.app"
Write-Host "==> Demo logins (needs DEMO_MODE_ENABLED=true in core env + NEXT_PUBLIC_DEMO_MODE=true on Vercel):"
Write-Host "     Buttons: 'Demo Student' / 'Demo Parent' on the login page."
Write-Host "     Seed/reset: docker compose exec core python scripts/seed_demo.py [--reset]"
Write-Host "==> Stop tunnel:  ngrok quit"
