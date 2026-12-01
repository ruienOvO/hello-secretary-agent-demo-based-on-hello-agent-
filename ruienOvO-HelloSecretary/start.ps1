param([switch]$Demo)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$py = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (!(Test-Path $py)) {
    python -m venv .venv
    if ($LASTEXITCODE -ne 0) {throw 'Python 3.13 is required'}
}
if (!(Test-Path '.venv\.hello-secretary-ready')) {
    & $py -m pip install -r requirements.txt -c requirements.lock.txt
    if ($LASTEXITCODE -ne 0) {throw 'Python dependency installation failed'}
    New-Item -ItemType File -Path '.venv\.hello-secretary-ready' -Force | Out-Null
}
$builtPage = Get-Item 'web\dist\index.html' -ErrorAction SilentlyContinue
$webInputs = @(Get-ChildItem 'web\src' -File -Recurse) + @(Get-ChildItem 'web' -File)
if (!$builtPage -or ($webInputs | Where-Object LastWriteTimeUtc -gt $builtPage.LastWriteTimeUtc | Select-Object -First 1)) {
    Push-Location web
    try {
        npm.cmd ci
        if ($LASTEXITCODE -ne 0) {throw 'npm ci failed'}
        npm.cmd run build
        if ($LASTEXITCODE -ne 0) {throw 'Frontend build failed'}
    } finally {Pop-Location}
}
if ($Demo) {
    $env:HELLOSECRETARY_DATA = Join-Path $PSScriptRoot '.local\demo'
    & $py -X utf8 main.py demo
    if ($LASTEXITCODE -ne 0) {throw 'Demo import failed'}
}
Write-Host 'Open http://127.0.0.1:8765/ (Ctrl+C to stop)'
& $py -X utf8 main.py serve

