# One-time: cutouts (BiRefNet, MIT) + item descriptions (Qwen3-VL-2B-Instruct, Apache-2.0, pinned) for the worker.
$MAC = "http://192.168.1.9"
$ROOT = "C:\istyles"
$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"
$PY = "$ROOT\venv\Scripts\python.exe"
function Log($m) { $l = "$(Get-Date -Format HH:mm:ss) setup: $m"; Write-Host $l; try { Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$MAC/log" -Body $l | Out-Null } catch {} }
Log "pip: torchvision (matching torch 2.14.1+cu130)"
& cmd /c "`"$PY`" -m pip install --disable-pip-version-check -q torch==2.14.1+cu130 torchvision --index-url https://download.pytorch.org/whl/cu130 2>&1" | ForEach-Object { Log "$_" }
Log "pip: einops kornia timm"
& cmd /c "`"$PY`" -m pip install --disable-pip-version-check -q einops kornia timm 2>&1" | ForEach-Object { Log "$_" }
& cmd /c "`"$PY`" -c `"import torch, torchvision; print('torch', torch.__version__, 'torchvision', torchvision.__version__, 'cuda', torch.cuda.is_available())`" 2>&1" | ForEach-Object { Log "$_" }
Log "birefnet files from the Mac"
New-Item -ItemType Directory -Force "$ROOT\birefnet" | Out-Null
foreach ($f in "birefnet.py","BiRefNet_config.py","config.json","REVISION","model.safetensors") {
    Invoke-WebRequest -UseBasicParsing -Uri "$MAC/pc/birefnet/$f" -OutFile "$ROOT\birefnet\$f"
}
Log "birefnet: $((Get-Item "$ROOT\birefnet\model.safetensors").Length) bytes"
Log "downloading Qwen3-VL-2B-Instruct (4.3 GB)"
$env:HF_HUB_OFFLINE = "0"; $env:HF_HUB_DISABLE_PROGRESS_BARS = "1"; $env:HF_HUB_DISABLE_TELEMETRY = "1"
& cmd /c "`"$PY`" -c `"from huggingface_hub import snapshot_download as s; print(s('Qwen/Qwen3-VL-2B-Instruct', revision='89644892e4d85e24eaac8bacfd4f463576704203'))`" 2>&1" | ForEach-Object { Log "$_" }
if ($LASTEXITCODE -eq 0) { New-Item -Force "$ROOT\setup2.done" | Out-Null; Log "done" } else { Log "FAILED $LASTEXITCODE" }
Log "restarting the worker with the new code"
taskkill /im python.exe /f | Out-Null
