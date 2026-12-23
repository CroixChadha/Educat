param(
    [switch]$WebOnly
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $ScriptDir
$BackendDir = Join-Path $RootDir "backend"
$FrontendDir = Join-Path $RootDir "frontend"
$DesktopDir = Join-Path $RootDir "desktop"

$HarnessPort = if ($env:HARNESS_PORT) { $env:HARNESS_PORT } else { "8420" }
$VitePort = if ($env:VITE_PORT) { $env:VITE_PORT } else { "5173" }
$BackendUrl = "http://127.0.0.1:$HarnessPort"
$FrontendUrl = "http://127.0.0.1:$VitePort"
# The backend only accepts browser requests from known origins (default :5173).
if (-not $env:HARNESS_ALLOWED_ORIGINS) {
    $env:HARNESS_ALLOWED_ORIGINS = "http://127.0.0.1:$VitePort,http://localhost:$VitePort"
}

$BackendProc = $null
$ViteProc = $null

function Stop-ProcessTree($Proc) {
    if ($null -ne $Proc -and -not $Proc.HasExited) {
        & taskkill /pid $Proc.Id /t /f | Out-Null
    }
}

try {
    Write-Host "==> Starting FastAPI backend on $BackendUrl..."
    if ((Get-Command uv -ErrorAction SilentlyContinue) -and (Test-Path (Join-Path $BackendDir "pyproject.toml"))) {
        $BackendProc = Start-Process -FilePath "uv" -ArgumentList @(
            "run", "--project", $BackendDir,
            "python", "-m", "uvicorn", "app.main:app",
            "--host", "127.0.0.1", "--port", $HarnessPort, "--reload"
        ) -WorkingDirectory $BackendDir -NoNewWindow -PassThru
    } else {
        $VenvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"
        if (-not (Test-Path $VenvPython)) {
            throw "Neither uv nor backend\.venv\Scripts\python.exe found. Run .\scripts\setup.ps1 first."
        }
        $BackendProc = Start-Process -FilePath $VenvPython -ArgumentList @(
            "-m", "uvicorn", "app.main:app",
            "--host", "127.0.0.1", "--port", $HarnessPort, "--reload"
        ) -WorkingDirectory $BackendDir -NoNewWindow -PassThru
    }

    Write-Host "==> Starting Vite frontend on $FrontendUrl..."
    $ViteProc = Start-Process -FilePath "npm" -ArgumentList @(
        "--prefix", $FrontendDir, "run", "dev", "--",
        "--host", "127.0.0.1", "--port", $VitePort
    ) -NoNewWindow -PassThru

    Start-Sleep -Seconds 2

    if ($WebOnly) {
        Write-Host "==> Web-only dev mode running at $FrontendUrl (Backend: $BackendUrl). Press Ctrl+C to stop."
        Wait-Process -Id $ViteProc.Id
    } else {
        Write-Host "==> Launching Electron desktop shell..."
        $env:ELECTRON_DEV = "1"
        $env:ELECTRON_SKIP_BACKEND = "1"
        $env:HARNESS_PORT = $HarnessPort
        $env:FRONTEND_DEV_URL = $FrontendUrl
        & npm --prefix "$DesktopDir" start
    }
} finally {
    Write-Host "==> Shutting down development servers..."
    Stop-ProcessTree $ViteProc
    Stop-ProcessTree $BackendProc
}
