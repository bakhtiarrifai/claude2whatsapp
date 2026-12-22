<#
Upload a report bundle to report-bot on report-server (Windows PowerShell 5.1+, OpenSSH client).
  powershell -File rbot-upload.ps1 -Report <report-name> -Bundle <folder> [-Server report-server] [-Id <bundle-id>] [-SendNow]
The folder must contain manifest.json plus the files it lists. Upload goes to a temp folder first and is
renamed + marked READY only when complete, so the dispatcher never sees a half-uploaded bundle.
#>
param(
  [Parameter(Mandatory = $true)][string]$Report,
  [Parameter(Mandatory = $true)][string]$Bundle,
  [string]$Server = "report-server",
  [string]$Id = (Get-Date -Format "yyyy-MM-dd_HHmmss"),
  [switch]$SendNow
)
$ErrorActionPreference = "Stop"
if ($Report -notmatch '^[a-z0-9][a-z0-9-]{1,40}$') { throw "Report name: lowercase letters, digits, '-'" }
if ($Id -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$') { throw "Bad bundle id" }
$src = (Resolve-Path $Bundle).Path
if (-not (Test-Path (Join-Path $src "manifest.json"))) { throw "manifest.json not found in $src" }
$tmp = "report-bot/outbox/$Report/.upload-$Id"
$dst = "report-bot/outbox/$Report/$Id"
ssh $Server "mkdir -p '$tmp' && chmod 700 report-bot/outbox/$Report"
if ($LASTEXITCODE) { throw "ssh failed" }
$files = Get-ChildItem -LiteralPath $src -File | ForEach-Object { $_.FullName }
scp -q $files "${Server}:$tmp/"
if ($LASTEXITCODE) { throw "scp failed" }
ssh $Server "[ ! -e '$dst' ] && mv -T '$tmp' '$dst' && python3 report-bot/bin/rbot validate '$dst' && touch '$dst/READY' || { echo 'DITOLAK: id bundle sudah ada atau bundle tidak valid' >&2; rm -rf '$tmp'; exit 1; }"
if ($LASTEXITCODE) { throw "bundle rejected (see message above); fix and upload again with a new -Id" }
Write-Host "READY: $dst  (dispatcher sends within ~2 min)"
if ($SendNow) { ssh $Server "python3 report-bot/bin/rbot send '$dst'" }
