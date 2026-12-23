param(
    [switch]$Rebuild
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $ScriptDir
$FrontendDir = Join-Path $RootDir "frontend"
$DesktopDir = Join-Path $RootDir "desktop"
$DistIndex = Join-Path $FrontendDir "dist\index.html"

if ($Rebuild -or -not (Test-Path $DistIndex)) {
    Write-Host "==> Building frontend production bundle..."
    & npm --prefix "$FrontendDir" run build
}

Write-Host "==> Launching Learning Agent Harness desktop app..."
& npm --prefix "$DesktopDir" start
