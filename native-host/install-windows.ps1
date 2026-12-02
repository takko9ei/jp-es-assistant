param(
  [Parameter()]
  [ValidatePattern('^[a-p]{32}$')]
  [string]$ExtensionId = 'kbjamkkcihacdimbicccmbnjjcdlaihk'
)

$ErrorActionPreference = 'Stop'
Get-Command node.exe -CommandType Application | Out-Null

$HostName = 'com.jp_es_assistant.codex'
$InstallDir = Join-Path $env:LOCALAPPDATA "JP ES Assistant\NativeMessagingHosts\$HostName"
New-Item -Path $InstallDir -ItemType Directory -Force | Out-Null
Copy-Item -Path (Join-Path $PSScriptRoot 'host.cjs'), (Join-Path $PSScriptRoot 'output-schema.json') -Destination $InstallDir -Force

$Launcher = Join-Path $InstallDir 'launch.cmd'
$Batch = '@echo off', 'setlocal DisableDelayedExpansion', 'node.exe "%~dp0host.cjs"', 'exit /b %errorlevel%'
[IO.File]::WriteAllLines($Launcher, $Batch, [Text.Encoding]::ASCII)

$Manifest = Join-Path $InstallDir "$HostName.json"
$Config = @{
  name = $HostName
  description = 'JP ES Assistant Codex bridge'
  path = $Launcher
  type = 'stdio'
  allowed_origins = @("chrome-extension://$ExtensionId/")
} | ConvertTo-Json
[IO.File]::WriteAllText($Manifest, $Config, [Text.UTF8Encoding]::new($false))

$RegistryKey = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName"
New-Item -Path $RegistryKey -Force | Out-Null
Set-Item -Path $RegistryKey -Value $Manifest
Write-Output "Installed $HostName for Chrome extension $ExtensionId"
