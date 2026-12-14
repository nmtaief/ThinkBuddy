<#
.SYNOPSIS
    One-Click Local PC Live Launcher for ThinkBuddy Decoupled RAG + ngrok.
#>
param(
    [string]$NgrokDomain = "",
    [switch]$StopDockerOnExit
)

$ErrorActionPreference = "Stop"

# 1. Preflight Checks
foreach ($cmd in @("docker", "python", "ngrok")) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
        Write-Error "Required command '$cmd' not found on PATH. Please install it and retry."
        exit 1
    }
}

# Load root .env without overwriting existing session env vars
$envFile = Join-Path (Get-Location) ".env"
if (Test-Path $envFile) {
    Get-Content $envFile | ForEach-Object {
        $line = $_.Trim()
        if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
            $parts = $line.Split("=", 2)
            $k = $parts[0].Trim()
            $v = $parts[1].Trim().Trim('"').Trim("'")
            if (-not [Environment]::GetEnvironmentVariable($k, "Process")) {
                [Environment]::SetEnvironmentVariable($k, $v, "Process")
            }
        }
    }
}

if (-not $NgrokDomain) {
    $NgrokDomain = [Environment]::GetEnvironmentVariable("NGROK_DOMAIN", "Process")
}

$hasKey = (
    [bool][Environment]::GetEnvironmentVariable("GEMINI_API_KEY", "Process") -or
    [bool][Environment]::GetEnvironmentVariable("DEEPSEEK_API_KEY", "Process") -or
    [bool][Environment]::GetEnvironmentVariable("ANTHROPIC_API_KEY", "Process")
)
if (-not $hasKey) {
    Write-Warning "None of GEMINI_API_KEY, DEEPSEEK_API_KEY, or ANTHROPIC_API_KEY are set in .env. Live LLM calls will fail until at least one key is configured."
}

$env:QDRANT_URL = "http://127.0.0.1:6333"
$env:RAG_RERANKER_ENABLED = "auto"

$uvicornProc = $null
$gatewayProc = $null
$ngrokProc = $null

try {
    # 2. Start Infrastructure & Wait for Qdrant Readiness
    Write-Host "Starting Qdrant and PostgreSQL via Docker Compose..." -ForegroundColor Cyan
    docker compose up -d qdrant postgres

    $qdrantReady = $false
    for ($i = 0; $i -lt 30; $i++) {
        try {
            $r = Invoke-WebRequest -Uri "http://127.0.0.1:6333/readyz" -UseBasicParsing -TimeoutSec 2
            if ($r.StatusCode -eq 200) {
                $qdrantReady = $true
                break
            }
        } catch {
            Start-Sleep -Seconds 1
        }
    }
    if (-not $qdrantReady) {
        throw "Qdrant did not become ready at http://127.0.0.1:6333/readyz within 30s."
    }
    Write-Host "Qdrant is ready." -ForegroundColor Green

    # 3. Start FastAPI core (8001) + gateway (8000) & Verify /health/rag
    # The tunnel must front the GATEWAY: Vercel's BACKEND_GATEWAY_URL points at the
    # gateway, which adds X-Internal-Service-Token when forwarding to core.
    # tunnelling core directly makes every BFF call fail 422 (missing header).
    New-Item -ItemType Directory -Force -Path "logs" | Out-Null
    $env:CORE_INTERNAL_URL = "http://127.0.0.1:8001"
    Write-Host "Starting ThinkBuddy Core backend on http://127.0.0.1:8001 (logs/uvicorn.log)..." -ForegroundColor Cyan
    $uvicornProc = Start-Process -FilePath "python" -ArgumentList @("-m", "uvicorn", "core.main:app", "--host", "127.0.0.1", "--port", "8001") -RedirectStandardOutput "logs\uvicorn.log" -RedirectStandardError "logs\uvicorn.err.log" -PassThru -NoNewWindow

    $ragHealth = $null
    for ($i = 0; $i -lt 45; $i++) {
        if ($uvicornProc.HasExited) {
            throw "Uvicorn exited unexpectedly with code $($uvicornProc.ExitCode)."
        }
        try {
            $resp = Invoke-RestMethod -Uri "http://127.0.0.1:8001/health/rag" -TimeoutSec 2
            if ($resp.qdrant_connected -eq $true) {
                $ragHealth = $resp
                break
            }
        } catch {
            Start-Sleep -Seconds 1
        }
    }
    if (-not $ragHealth) {
        throw "FastAPI /health/rag did not become healthy within 45s."
    }

    Write-Host "Starting ThinkBuddy Gateway on http://127.0.0.1:8000 (logs/gateway.log)..." -ForegroundColor Cyan
    $gatewayProc = Start-Process -FilePath "python" -ArgumentList @("-m", "uvicorn", "gateway.main:app", "--host", "127.0.0.1", "--port", "8000") -RedirectStandardOutput "logs\gateway.log" -RedirectStandardError "logs\gateway.err.log" -PassThru -NoNewWindow
    $gatewayReady = $false
    for ($i = 0; $i -lt 20; $i++) {
        if ($gatewayProc.HasExited) {
            throw "Gateway exited unexpectedly with code $($gatewayProc.ExitCode). See logs/gateway.err.log."
        }
        try {
            $gw = Invoke-RestMethod -Uri "http://127.0.0.1:8000/healthz" -TimeoutSec 2
            if ($gw.service -eq "gateway") { $gatewayReady = $true; break }
        } catch {
            Start-Sleep -Seconds 1
        }
    }
    if (-not $gatewayReady) {
        throw "Gateway /healthz did not become healthy within 20s. See logs/gateway.err.log."
    }

    Write-Host "============================================================" -ForegroundColor Green
    Write-Host " ThinkBuddy Decoupled RAG Backend Ready" -ForegroundColor Green
    Write-Host "  Qdrant Points       : $($ragHealth.qdrant_points_count)"
    Write-Host "  Syllabus Chapters   : $($ragHealth.syllabus_chapters_count)"
    Write-Host "  Reranker Active     : $($ragHealth.reranker_active)"
    Write-Host "  Configured Providers: $($ragHealth.configured_providers -join ', ')"
    Write-Host "============================================================" -ForegroundColor Green

    # 4. Start ngrok Tunnel
    $ngrokArgs = @("http", "8000")
    if ($NgrokDomain) {
        $cleanDomain = $NgrokDomain -replace '^https?://', '' -replace '/+$', ''
        $ngrokArgs += @("--url", "https://$cleanDomain")
        $publicUrl = "https://$cleanDomain"
    } else {
        $publicUrl = "<check-ngrok-dashboard-for-https-url>"
    }

    Write-Host "Starting ngrok tunnel..." -ForegroundColor Cyan
    $ngrokProc = Start-Process -FilePath "ngrok" -ArgumentList $ngrokArgs -PassThru -NoNewWindow

    Write-Host ""
    Write-Host "Set this in Vercel Environment Variables:" -ForegroundColor Yellow
    Write-Host "  BACKEND_GATEWAY_URL=$publicUrl"
    Write-Host ""
    Write-Host "Verify live deployment with:" -ForegroundColor Yellow
    Write-Host "  python scripts/verify_live_deployment.py --web-url https://thinkbuddy-web.vercel.app --backend-url $publicUrl"
    Write-Host ""
    Write-Host "Press Ctrl+C to stop ngrok and FastAPI cleanly..." -ForegroundColor Gray

    while (-not $uvicornProc.HasExited -and -not $gatewayProc.HasExited -and -not $ngrokProc.HasExited) {
        Start-Sleep -Seconds 1
    }
}
finally {
    Write-Host "`nShutting down ThinkBuddy local live processes..." -ForegroundColor Yellow
    if ($ngrokProc -and -not $ngrokProc.HasExited) {
        Stop-Process -Id $ngrokProc.Id -Force -ErrorAction SilentlyContinue
    }
    if ($uvicornProc -and -not $uvicornProc.HasExited) {
        Stop-Process -Id $uvicornProc.Id -Force -ErrorAction SilentlyContinue
    }
    if ($gatewayProc -and -not $gatewayProc.HasExited) {
        Stop-Process -Id $gatewayProc.Id -Force -ErrorAction SilentlyContinue
    }
    if ($StopDockerOnExit) {
        docker compose stop qdrant postgres
    }
}
