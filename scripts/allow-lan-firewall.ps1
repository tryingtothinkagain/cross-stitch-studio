<#
.SYNOPSIS
    Adds a Windows Defender Firewall inbound rule so your iPad and other devices
    on your local network can connect to Cross-Stitch Studio.

.DESCRIPTION
    Run this script once in an Administrator PowerShell window if your iPad
    cannot reach http://<your-pc-ip>:8080 (especially when Windows classifies
    your home network adapter as "Public").
#>
param(
    [int]$Port = 8080
)

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)
if (-not $isAdmin) {
    Write-Host "Re-launching as Administrator to configure Windows Firewall for TCP port $Port..."
    Start-Process powershell -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Port $Port"
    exit
}

$ruleName = "Cross-Stitch Studio (LAN Port $Port)"
$existing = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
if ($existing) {
    Remove-NetFirewallRule -DisplayName $ruleName
}

New-NetFirewallRule `
    -DisplayName $ruleName `
    -Direction Inbound `
    -Action Allow `
    -Protocol TCP `
    -LocalPort $Port `
    -Profile Private,Public `
    -RemoteAddress LocalSubnet `
    -Description "Allows local-network devices (such as an iPad) to access Cross-Stitch Studio." | Out-Null

Write-Host "Windows Firewall rule '$ruleName' added for LocalSubnet on TCP port $Port." -ForegroundColor Green
Read-Host "Press Enter to close"
