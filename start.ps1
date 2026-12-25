param(
    [int]$Port = 8080,
    [string]$BindHost = "0.0.0.0"
)
Set-Location $PSScriptRoot
$env:STITCH_WRAPPER = "1"
do {
    py server.py --host $BindHost --port $Port
    $rc = $LASTEXITCODE
    if ($rc -eq 42) {
        Write-Host "`nUpdate installed! Restarting Cross-Stitch Studio...`n" -ForegroundColor Green
    }
} while ($rc -eq 42)
