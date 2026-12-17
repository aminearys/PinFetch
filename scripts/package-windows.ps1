# PinFetch - Windows portable package
# Builds the app and creates release\PinFetch-<version>-win-x64.zip.
# The package includes a Node.js runtime, so users do not need to install Node.js.

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot

$packageInfo = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json
$version = [string]$packageInfo.version
$releaseRoot = Join-Path $projectRoot 'release'
$stage = Join-Path $releaseRoot 'PinFetch'
$zipPath = Join-Path $releaseRoot "PinFetch-$version-win-x64.zip"

$npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npmCommand) {
    $npmCommand = Get-Command npm -ErrorAction SilentlyContinue
}
if (-not $npmCommand) {
    throw 'npm was not found. Install Node.js 24 LTS and run this script again.'
}

$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCommand) {
    throw 'Node.js was not found. Install Node.js 24 LTS and run this script again.'
}
$nodeExe = $nodeCommand.Source
if (-not (Test-Path -LiteralPath $nodeExe)) {
    throw "The Node.js runtime was not found at $nodeExe."
}

Write-Host 'Building PinFetch...' -ForegroundColor Cyan
& $npmCommand.Source run build
if ($LASTEXITCODE -ne 0) {
    throw 'The build failed. See the messages above.'
}

Write-Host 'Preparing the package folder...' -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $releaseRoot | Out-Null
if (Test-Path -LiteralPath $stage) {
    Remove-Item -LiteralPath $stage -Recurse -Force
}
if (Test-Path -LiteralPath $zipPath) {
    Remove-Item -LiteralPath $zipPath -Force
}
New-Item -ItemType Directory -Force -Path (Join-Path $stage 'dist\backend') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $stage 'runtime') | Out-Null

Copy-Item -LiteralPath (Join-Path $projectRoot 'dist\backend\server.js') -Destination (Join-Path $stage 'dist\backend\server.js')
Copy-Item -LiteralPath (Join-Path $projectRoot 'dist\web') -Destination (Join-Path $stage 'dist\web') -Recurse
Copy-Item -LiteralPath (Join-Path $projectRoot 'browser-extension') -Destination (Join-Path $stage 'browser-extension') -Recurse
Copy-Item -LiteralPath (Join-Path $projectRoot 'package.json') -Destination (Join-Path $stage 'package.json')
Copy-Item -LiteralPath (Join-Path $projectRoot 'package-lock.json') -Destination (Join-Path $stage 'package-lock.json')
Copy-Item -LiteralPath (Join-Path $projectRoot 'launch-PinFetch.ps1') -Destination (Join-Path $stage 'launch-PinFetch.ps1')
Copy-Item -LiteralPath (Join-Path $projectRoot 'launch-PinFetch.bat') -Destination (Join-Path $stage 'Start PinFetch.bat')
Copy-Item -LiteralPath (Join-Path $projectRoot 'packaging\START-HERE.txt') -Destination (Join-Path $stage 'START HERE.txt')
Copy-Item -LiteralPath $nodeExe -Destination (Join-Path $stage 'runtime\node.exe')

$nodeLicense = Join-Path (Split-Path -Parent $nodeExe) 'LICENSE'
if (-not (Test-Path -LiteralPath $nodeLicense)) {
    $nodeLicense = Join-Path $projectRoot 'packaging\NODE-LICENSE.txt'
}
if (Test-Path -LiteralPath $nodeLicense) {
    Copy-Item -LiteralPath $nodeLicense -Destination (Join-Path $stage 'runtime\LICENSE-node.txt')
}

Write-Host 'Installing production dependencies...' -ForegroundColor Cyan
Push-Location -LiteralPath $stage
try {
    & $npmCommand.Source ci --omit=dev --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) {
        throw 'Could not install production dependencies.'
    }
} finally {
    Pop-Location
}

$requiredFiles = @(
    'runtime\node.exe',
    'dist\backend\server.js',
    'dist\web\index.html',
    'browser-extension\manifest.json',
    'node_modules\express\package.json',
    'node_modules\archiver\package.json',
    'Start PinFetch.bat',
    'launch-PinFetch.ps1',
    'START HERE.txt'
)
foreach ($relativePath in $requiredFiles) {
    if (-not (Test-Path -LiteralPath (Join-Path $stage $relativePath))) {
        throw "The package is missing $relativePath."
    }
}

Write-Host 'Creating the ZIP archive...' -ForegroundColor Cyan
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
    $stage,
    $zipPath,
    [System.IO.Compression.CompressionLevel]::Optimal,
    $true
)

$sizeMb = [math]::Round((Get-Item -LiteralPath $zipPath).Length / 1MB, 1)
Write-Host ''
Write-Host 'Package ready.' -ForegroundColor Green
Write-Host "  ZIP    : $zipPath"
Write-Host "  Folder : $stage"
Write-Host "  Size   : $sizeMb MB"
