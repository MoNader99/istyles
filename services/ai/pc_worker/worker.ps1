# Starts the I Styles render worker on the home PC and restarts it if it exits. Close this window to stop it.
$MAC = "http://192.168.1.9"
$ROOT = "C:\istyles"
$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"
$env:PYTHONUNBUFFERED = "1"
$env:HF_HUB_DISABLE_PROGRESS_BARS = "1"
$env:HF_HUB_DISABLE_TELEMETRY = "1"
$env:USE_HUB_KERNELS = "0"
$env:HF_HUB_OFFLINE = "1"
# keep the PC awake while the worker runs (display may sleep)
Add-Type -Name P -Namespace W -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'
[W.P]::SetThreadExecutionState([uint32]"0x80000001") | Out-Null
while ($true) {
    try {
        Invoke-WebRequest -UseBasicParsing -Uri "$MAC/pc/worker.py" -OutFile "$ROOT\worker.py"
        Invoke-WebRequest -UseBasicParsing -Uri "$MAC/pc/worker.env" -OutFile "$ROOT\worker.env"
    } catch { Write-Host "mac not reachable, using local copy" }
    & cmd /c "`"$ROOT\venv\Scripts\python.exe`" `"$ROOT\worker.py`" 2>&1"
    Write-Host "worker exited ($LASTEXITCODE), restarting in 5 s"
    Start-Sleep 5
}
