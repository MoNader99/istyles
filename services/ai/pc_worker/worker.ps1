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
# one-time setup for cutouts (BiRefNet) and item descriptions (Qwen3-VL-2B, Apache-2.0, pinned revision)
if (-not (Test-Path "$ROOT\setup2.done")) {
    Write-Host "installing cutout + description support (one time)..."
    & "$ROOT\venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q "torch==2.14.1+cu130" torchvision --index-url https://download.pytorch.org/whl/cu130
    & "$ROOT\venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q einops kornia timm
    New-Item -ItemType Directory -Force "$ROOT\birefnet" | Out-Null
    foreach ($f in "birefnet.py","BiRefNet_config.py","config.json","REVISION","model.safetensors") {
        Invoke-WebRequest -UseBasicParsing -Uri "$MAC/pc/birefnet/$f" -OutFile "$ROOT\birefnet\$f"
    }
    $env:HF_HUB_OFFLINE = "0"
    & "$ROOT\venv\Scripts\python.exe" -c "from huggingface_hub import snapshot_download as s; print(s('Qwen/Qwen3-VL-2B-Instruct', revision='89644892e4d85e24eaac8bacfd4f463576704203'))"
    $env:HF_HUB_OFFLINE = "1"
    if ($LASTEXITCODE -eq 0) { New-Item "$ROOT\setup2.done" | Out-Null }
}
while ($true) {
    try {
        Invoke-WebRequest -UseBasicParsing -Uri "$MAC/pc/worker.py" -OutFile "$ROOT\worker.py"
        Invoke-WebRequest -UseBasicParsing -Uri "$MAC/pc/worker.env" -OutFile "$ROOT\worker.env"
    } catch { Write-Host "mac not reachable, using local copy" }
    & cmd /c "`"$ROOT\venv\Scripts\python.exe`" `"$ROOT\worker.py`" 2>&1"
    Write-Host "worker exited ($LASTEXITCODE), restarting in 5 s"
    Start-Sleep 5
}
