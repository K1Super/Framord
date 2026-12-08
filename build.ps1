param(
  [switch]$Clean
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$package = Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json
Write-Host ("Building {0} {1} (x64)" -f $package.productName, $package.version)

if (-not (Test-Path -LiteralPath 'node_modules\electron-builder')) {
  throw 'electron-builder is not installed. Run: npm install'
}

if ($Clean) {
  Write-Host 'Clean build: removing dist'
  if (Test-Path -LiteralPath 'dist') {
    Remove-Item -LiteralPath 'dist' -Recurse -Force
  }
}

$env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'

& npm run release
if ($LASTEXITCODE -ne 0) {
  throw ("electron-builder failed with exit code {0}" -f $LASTEXITCODE)
}

Write-Host ''
Write-Host 'Artifacts:'
Get-ChildItem -LiteralPath 'dist' -File | Sort-Object Name | ForEach-Object {
  Write-Host ("  {0}  {1:N1} MB" -f $_.Name, ($_.Length / 1MB))
}
