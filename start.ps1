param(
    [int]$Port = 8080,
    [string]$BindHost = "0.0.0.0"
)
Set-Location $PSScriptRoot
py server.py --host $BindHost --port $Port
