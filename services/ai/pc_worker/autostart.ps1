# Makes the I Styles render worker start automatically when this Windows user signs in (Startup folder, no admin).
# Undo: delete "istyles-worker.cmd" from the Startup folder (Win+R, shell:startup).
$MAC = "http://192.168.1.9"
$startup = [Environment]::GetFolderPath("Startup")
$cmd = Join-Path $startup "istyles-worker.cmd"
$body = @"
@echo off
rem I Styles render worker: fetch the newest launcher from the Mac (home LAN or Tailscale), then run it minimized.
powershell -NoProfile -Command "foreach (`$m in 'http://192.168.1.9','http://100.79.220.105') { try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 -Uri `$m/pc/worker.ps1 -OutFile C:\istyles\worker.ps1; break } catch {} }"
start "I Styles worker" /min powershell -NoProfile -ExecutionPolicy Bypass -File C:\istyles\worker.ps1
"@
Set-Content -Path $cmd -Value $body -Encoding ASCII
$line = "$(Get-Date -Format HH:mm:ss) autostart: installed $cmd"
Write-Host $line
try { Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$MAC/log" -Body $line | Out-Null } catch {}
