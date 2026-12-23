# One-time Tailscale install on the home PC (private network for the phone and the Mac). Run as administrator.
# Downloads the official MSI, checks its signature, installs it with a log and reports the result to the Mac.
$MAC = "http://192.168.1.9"
$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"
function Say($m) {
    $line = "$(Get-Date -Format HH:mm:ss) tailscale: $m"
    Write-Host $line
    try { Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$MAC/log" -Body $line | Out-Null } catch {}
}
$ver = "1.106.6"
$msi = "C:\istyles\tailscale-setup-$ver-amd64.msi"
$log = "C:\istyles\tailscale-install.log"
if (-not (Test-Path $msi)) {
    Say "downloading the official MSI $ver"
    Invoke-WebRequest -UseBasicParsing -Uri "https://pkgs.tailscale.com/stable/tailscale-setup-$ver-amd64.msi" -OutFile $msi
}
$sig = Get-AuthenticodeSignature $msi
Say "signature: $($sig.Status) by $($sig.SignerCertificate.Subject)"
if ($sig.Status -ne "Valid" -or $sig.SignerCertificate.Subject -notmatch "Tailscale") { Say "signature check failed: not installing"; exit 1 }
$svc = Get-Service Tailscale -ErrorAction SilentlyContinue
if ($svc) { Say "already installed: service $($svc.Status)" }
$pending = (Test-Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending") -or
           (Test-Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired")
Say "reboot pending: $pending"
$p = Start-Process msiexec.exe -Wait -PassThru -ArgumentList "/i `"$msi`" /qn /norestart /l*v `"$log`""
Say "msiexec exit code $($p.ExitCode)"
if ($p.ExitCode -ne 0 -and (Test-Path $log)) {
    $lines = Get-Content $log
    $i = ($lines | Select-String -SimpleMatch "Return value 3" | Select-Object -First 1).LineNumber
    if ($i) { $lines[[Math]::Max(0, $i - 25)..($i - 1)] | Where-Object { $_.Trim() } | ForEach-Object { Say ("  " + $_.Substring(0, [Math]::Min(220, $_.Length))) } }
    $lines | Select-String -Pattern "error \d{4}|Error \d{4}" | Select-Object -First 6 | ForEach-Object { Say ("  " + $_.Line.Substring(0, [Math]::Min(220, $_.Line.Length))) }
}
$svc = Get-Service Tailscale -ErrorAction SilentlyContinue
Say "service after install: $(if ($svc) { $svc.Status } else { 'missing' })"
