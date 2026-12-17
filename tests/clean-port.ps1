# clean-port.ps1 - Kill all processes listening on a single port until it is free.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File clean-port.ps1 -Port 8000
# History: replaces inline PowerShell (quoting + closing parens broke cmd parsing in .bat files).
# Loops repeatedly (Get-NetTCPConnection -> Stop-Process) until no listener remains,
# preventing "two uvicorn processes fighting over the same port".
param(
    [Parameter(Mandatory=$true)]
    [int]$Port
)

for ($i = 0; $i -lt 30; $i++) {
    $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if (-not $conns) { break }
    $conns | ForEach-Object {
        Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 500
}

exit 0
