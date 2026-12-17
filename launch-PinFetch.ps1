# PinFetch - Windows launch script
# Starts the local server in this window and opens the app in your default browser.
# Use -NoBrowser when you only want to start the server (for example, on a remote machine).

param([switch]$NoBrowser)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

function Read-EnvFilePort {
    param([string]$EnvPath)
    $found = $null
    if (Test-Path -LiteralPath $EnvPath) {
        foreach ($line in Get-Content -LiteralPath $EnvPath) {
            if ($line -match '^\s*PORT\s*=\s*(\d{1,5})\s*(#.*)?$') {
                $candidate = [int]$Matches[1]
                if ($candidate -ge 1 -and $candidate -le 65535) {
                    $found = $candidate
                }
            }
        }
    }
    return $found
}

$port = Read-EnvFilePort -EnvPath (Join-Path $PSScriptRoot '.env')
if ($null -eq $port) {
    $envPortText = $env:PORT
    if ($envPortText -match '^\s*(\d{1,5})\s*$') {
        $envPort = [int]$Matches[1]
        if ($envPort -ge 1 -and $envPort -le 65535) {
            $port = $envPort
        }
    }
}
if ($null -eq $port) {
    $port = 8787
}

# Keep the server port and the browser URL in sync.
$env:PORT = [string]$port
$url = "http://127.0.0.1:$port"

$serverPath = Join-Path $PSScriptRoot 'dist\backend\server.js'
$webIndexPath = Join-Path $PSScriptRoot 'dist\web\index.html'
if (-not (Test-Path -LiteralPath $serverPath) -or -not (Test-Path -LiteralPath $webIndexPath)) {
    Write-Host 'PinFetch is not built yet.' -ForegroundColor Yellow
    Write-Host 'Run setup-PinFetch.bat first, then run launch-PinFetch.bat again.'
    exit 1
}

$bundledNode = Join-Path $PSScriptRoot 'runtime\node.exe'
if (Test-Path -LiteralPath $bundledNode) {
    $nodePath = $bundledNode
} else {
    $nodeCommand = Get-Command node -ErrorAction SilentlyContinue
    if (-not $nodeCommand) {
        Write-Host 'Node.js was not found. Install Node.js 24 LTS from https://nodejs.org/en/download' -ForegroundColor Red
        Write-Host 'Then run setup-PinFetch.bat again.'
        exit 1
    }
    $nodePath = $nodeCommand.Source
}

# If PinFetch is already running on this port, open it instead of starting a second copy.
$alreadyRunning = $false
try {
    $health = Invoke-RestMethod -Uri "$url/api/health" -TimeoutSec 2
    if ($health -and $health.name -eq 'PinFetch') {
        $alreadyRunning = $true
    }
} catch {
    $alreadyRunning = $false
}
if ($alreadyRunning) {
    Write-Host "PinFetch is already running at $url" -ForegroundColor Green
    if (-not $NoBrowser) {
        Start-Process $url
    }
    exit 0
}

$browserOpener = $null
if (-not $NoBrowser) {
    # Open the browser from a background job once the local server answers.
    $browserOpener = Start-Job -ScriptBlock {
        param($healthUrl, $appUrl)
        for ($i = 0; $i -lt 60; $i++) {
            Start-Sleep -Milliseconds 500
            try {
                $response = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 1
                if ($response -and $response.name -eq 'PinFetch') {
                    Start-Process $appUrl
                    return
                }
            } catch {
                # Server is still starting.
            }
        }
    } -ArgumentList "$url/api/health", $url
}

Write-Host ''
Write-Host "Starting PinFetch at $url" -ForegroundColor Green
Write-Host 'Keep this window open while you use the app. Press Ctrl+C to stop PinFetch.'
Write-Host ''

try {
    & $nodePath $serverPath
} finally {
    if ($browserOpener) {
        Stop-Job -Job $browserOpener -ErrorAction SilentlyContinue
        Remove-Job -Job $browserOpener -Force -ErrorAction SilentlyContinue
    }
}
exit $LASTEXITCODE
