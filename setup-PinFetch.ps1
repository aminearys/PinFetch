# PinFetch - Windows setup script
# Installs dependencies and builds the app. Run through setup-PinFetch.bat.

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

Write-Host ''
Write-Host 'PinFetch setup' -ForegroundColor Cyan
Write-Host '---------------' -ForegroundColor Cyan

$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCommand) {
    Write-Host 'Node.js was not found on this computer.' -ForegroundColor Red
    Write-Host 'Install Node.js 24 LTS (minimum 22.5) from https://nodejs.org/en/download'
    Write-Host 'Then run setup-PinFetch.bat again.'
    exit 1
}

$nodeVersion = (& node -p "process.versions.node").Trim()
$versionParts = $nodeVersion.Split('.')
$major = [int]$versionParts[0]
$minor = [int]$versionParts[1]
if ($major -lt 22 -or ($major -eq 22 -and $minor -lt 5)) {
    Write-Host "Node.js $nodeVersion is too old." -ForegroundColor Red
    Write-Host 'PinFetch needs Node.js 22.5 or newer. Node.js 24 LTS is recommended.'
    Write-Host 'Download it from https://nodejs.org/en/download and run setup-PinFetch.bat again.'
    exit 1
}

$npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npmCommand) {
    $npmCommand = Get-Command npm -ErrorAction SilentlyContinue
}
if (-not $npmCommand) {
    Write-Host 'npm was not found. Reinstall Node.js with the default npm option.' -ForegroundColor Red
    exit 1
}

Write-Host "Node.js $nodeVersion and npm found."

if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'package-lock.json')) {
    Write-Host 'Installing dependencies with npm ci...'
    & $npmCommand.Source ci
} else {
    Write-Host 'Installing dependencies with npm install...'
    & $npmCommand.Source install
}
if ($LASTEXITCODE -ne 0) {
    Write-Host ''
    Write-Host 'Dependency installation failed.' -ForegroundColor Red
    Write-Host 'Check your internet connection and try again.'
    exit 1
}

Write-Host 'Building the frontend and backend...'
& $npmCommand.Source run build
if ($LASTEXITCODE -ne 0) {
    Write-Host ''
    Write-Host 'The build failed. See the messages above.' -ForegroundColor Red
    exit 1
}

$envPath = Join-Path $PSScriptRoot '.env'
if (-not (Test-Path -LiteralPath $envPath)) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot '.env.example') -Destination $envPath
    Write-Host 'Created .env from .env.example.'
}

Write-Host ''
if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'dist\backend\server.js')) -or -not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'dist\web\index.html'))) {
    Write-Host 'Build output is missing after the build step.' -ForegroundColor Red
    exit 1
}

Write-Host 'Setup complete.' -ForegroundColor Green
Write-Host ''
Write-Host 'Next steps:'
Write-Host '  1. Double-click launch-PinFetch.bat to start PinFetch.'
  Write-Host '  2. Install the PinFetch Browser Collector extension from the browser-extension folder (see README).'
Write-Host ''
Write-Host 'Optional: run "npm test" in this folder to run the automated tests.'
exit 0
