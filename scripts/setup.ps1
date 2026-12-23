$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $ScriptDir
$BackendDir = Join-Path $RootDir "backend"
$FrontendDir = Join-Path $RootDir "frontend"
$DesktopDir = Join-Path $RootDir "desktop"

Write-Host "==> Learning Agent Harness Setup (Windows)"
Write-Host "    Workspace: $RootDir"

if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw "node and npm are required (Node 20+ recommended). Install via https://nodejs.org or 'winget install OpenJS.NodeJS.LTS'."
}
Write-Host "==> Node $(node -v) / npm $(npm -v)"

$PyProject = Join-Path $BackendDir "pyproject.toml"
if (Test-Path $PyProject) {
    if (Get-Command uv -ErrorAction SilentlyContinue) {
        Write-Host "==> Syncing backend Python dependencies with uv..."
        uv sync --project "$BackendDir"
    } else {
        Write-Host "TIP: Install uv for faster Python dependency management: winget install astral-sh.uv"
        $PythonCmd = Get-Command python -ErrorAction SilentlyContinue
        if (-not $PythonCmd) {
            throw "Neither uv nor python (3.12+) was found."
        }
        $VenvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"
        if (-not (Test-Path $VenvPython)) {
            & $PythonCmd.Source -m venv (Join-Path $BackendDir ".venv")
        }
        & $VenvPython -m pip install --upgrade pip
        & $VenvPython -m pip install -e "$BackendDir[dev]"
    }
}

if (Test-Path (Join-Path $FrontendDir "package.json")) {
    Write-Host "==> Installing frontend dependencies..."
    npm --prefix "$FrontendDir" install
}

if (Test-Path (Join-Path $DesktopDir "package.json")) {
    Write-Host "==> Installing desktop shell dependencies..."
    npm --prefix "$DesktopDir" install
}

Write-Host ""
Write-Host "==> Setup complete!"
Write-Host "    Dev mode:       .\scripts\dev.ps1"
Write-Host "    Web-only dev:   .\scripts\dev.ps1 -WebOnly"
Write-Host "    Desktop launch: .\scripts\start.ps1"
