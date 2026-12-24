"""I Styles render worker for the home PC (Windows, NVIDIA GPU). FLUX.2 klein 4B (Apache-2.0), 4-bit NF4.

Loads the model once and keeps it warm, long-polls the Mac for jobs (outbound only: no open port on this PC),
renders, posts the images back. Inputs live in memory only; nothing is written to disk.
Env: RENDER_MACS (comma list, tried in order with failover; default: home LAN, then the Mac's Tailscale address), RENDER_WORKER_TOKEN (or C:\\istyles\\worker.env).
"""
import base64
import gc
import hashlib
import io
import json
import os
import sys
import time
import traceback
import urllib.error
import urllib.request

os.environ["USE_HUB_KERNELS"] = "0"   # never download/execute hub "kernels" (remote code)
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")

import torch
from PIL import Image

# Home LAN first (fastest), then the Mac's private Tailscale address for when the Mac is away from home.
MACS = [m.strip().rstrip("/") for m in os.environ.get("RENDER_MACS", "http://192.168.1.9,http://100.79.220.105").split(",") if m.strip()]
MAC = MACS[0]
REPO, REV = "black-forest-labs/FLUX.2-klein-4B", "e7b7dc27f91deacad38e78976d1f2b499d76a294"
ENV_FILE = r"C:\istyles\worker.env"


def token():
    t = os.environ.get("RENDER_WORKER_TOKEN", "")
    if not t and os.path.exists(ENV_FILE):
        for line in open(ENV_FILE):
            if line.startswith("RENDER_WORKER_TOKEN="):
                t = line.split("=", 1)[1].strip()
    if len(t) < 32:
        sys.exit("missing RENDER_WORKER_TOKEN")
    return t


TOKEN = token()
CODE = hashlib.sha256(open(__file__, "rb").read()).hexdigest()[:16]   # the Mac asks for a restart when this changes
BIREFNET_DIR = r"C:\istyles\birefnet"
VLM_REPO, VLM_REV = "Qwen/Qwen3-VL-2B-Instruct", "89644892e4d85e24eaac8bacfd4f463576704203"   # Apache-2.0


def log(msg):
    line = f"{time.strftime('%H:%M:%S')} {msg}"
    print(line, flush=True)
    try:
        urllib.request.urlopen(urllib.request.Request(f"{MAC}/log", data=line.encode(), method="POST"), timeout=5)
    except Exception:
        pass


def load():
    from huggingface_hub import snapshot_download
    from diffusers import Flux2KleinPipeline, Flux2Transformer2DModel, BitsAndBytesConfig as DBnb
    from transformers import AutoModelForCausalLM, BitsAndBytesConfig as TBnb
    path = snapshot_download(REPO, revision=REV, local_files_only=True)
    nf4 = dict(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.bfloat16)
    t0 = time.time()
    tr = Flux2Transformer2DModel.from_pretrained(path, subfolder="transformer", torch_dtype=torch.bfloat16,
                                                 quantization_config=DBnb(**nf4))
    te = AutoModelForCausalLM.from_pretrained(path, subfolder="text_encoder", dtype=torch.bfloat16, use_kernels=False,
                                              quantization_config=TBnb(**nf4))
    pipe = Flux2KleinPipeline.from_pretrained(path, transformer=tr, text_encoder=te, torch_dtype=torch.bfloat16)
    # Measured on the RTX 3060 8 GB (2026-12-23): keeping text encoder + transformer resident peaks at 7.6 GB and
    # Windows spills into shared RAM (27 s -> 82 s per image). Offload (they take turns, ~1 s of swapping) is faster.
    if os.environ.get("RENDER_RESIDENT") == "1":
        pipe.to("cuda")
        pipe.resident = True
    else:
        pipe.enable_model_cpu_offload()
        pipe.resident = False
    pipe.set_progress_bar_config(disable=True)
    log(f"model loaded in {time.time() - t0:.0f}s on {torch.cuda.get_device_name(0)} "
        f"({'resident' if pipe.resident else 'cpu-offload'}, {torch.cuda.memory_allocated() / 2**30:.1f} GB)")
    return pipe


def info(mode, caps):
    p = torch.cuda.get_device_properties(0)
    return json.dumps({"gpu": p.name, "vram_gb": round(p.total_memory / 2**30, 1), "model": "FLUX.2-klein-4B nf4",
                       "revision": REV[:8], "mode": mode, "caps": caps, "code": CODE})


class Extras:
    """BiRefNet (MIT) for cutouts, kept on the GPU (0.5 GB); Qwen3-VL-2B (Apache-2.0) for descriptions, kept in
    RAM and moved to the GPU only while it answers, so the image model keeps its memory."""

    def __init__(self):
        self.seg = self.vlm = self.proc = None

    def load(self):
        caps = ["generate"]
        try:
            from transformers import AutoModelForImageSegmentation
            m = AutoModelForImageSegmentation.from_pretrained(BIREFNET_DIR, trust_remote_code=True, local_files_only=True)
            self.seg = m.to("cuda").half().eval()
            caps.append("segment")
        except Exception:
            log("segmentation unavailable: " + traceback.format_exc()[-400:])
        try:
            from huggingface_hub import snapshot_download
            from transformers import AutoProcessor, Qwen3VLForConditionalGeneration
            path = snapshot_download(VLM_REPO, revision=VLM_REV, local_files_only=True)
            self.proc = AutoProcessor.from_pretrained(path)
            self.vlm = Qwen3VLForConditionalGeneration.from_pretrained(path, dtype=torch.bfloat16).eval()
            caps += ["describe", "chat"]   # chat: the same model, text only (stylist sentences)
            caps.append("fashn-eval")      # evaluation only, installed on first request (see fashn())
        except Exception:
            log("description model unavailable: " + traceback.format_exc()[-400:])
        return caps

    @torch.inference_mode()
    def segment(self, img):
        import numpy as np
        x = torch.from_numpy(np.array(img.convert("RGB").resize((1024, 1024), Image.BILINEAR))).float()
        x = (x.permute(2, 0, 1)[None] / 255.0 - torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1)) \
            / torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1)
        pred = self.seg(x.cuda().half())[-1].sigmoid()[0, 0].float().cpu().numpy()
        m = Image.fromarray((pred * 255).clip(0, 255).astype("uint8")).resize(img.size, Image.BILINEAR)
        buf = io.BytesIO(); m.save(buf, "PNG")
        return {"masks": [base64.b64encode(buf.getvalue()).decode()]}

    @torch.inference_mode()
    def describe(self, img, prompt, max_new_tokens=300, pipe=None):
        # Qwen3-VL (bf16, 4.3 GB) needs the room of the resident image model: park that in RAM meanwhile.
        parked = []
        if pipe is not None and getattr(pipe, "resident", False):
            free = torch.cuda.mem_get_info()[0] / 2**30
            if free < 5.0:
                for name in ("text_encoder", "transformer"):
                    getattr(pipe, name).to("cpu")
                    parked.append(name)
                torch.cuda.empty_cache()
        self.vlm.to("cuda")
        try:
            content = ([{"type": "image", "image": img}] if img is not None else []) + [{"type": "text", "text": prompt}]
            msgs = [{"role": "user", "content": content}]
            inputs = self.proc.apply_chat_template(msgs, tokenize=True, add_generation_prompt=True,
                                                   return_dict=True, return_tensors="pt").to("cuda")
            out = self.vlm.generate(**inputs, max_new_tokens=int(max_new_tokens), do_sample=False)
            text = self.proc.batch_decode(out[:, inputs["input_ids"].shape[1]:], skip_special_tokens=True)[0]
        finally:
            self.vlm.to("cpu")
            torch.cuda.empty_cache()
            for name in parked:
                getattr(pipe, name).to("cuda")
        return {"text": text}


def http(method, path, body=None, timeout=40, extra=None):
    """Request to the current Mac address; when it cannot be reached, fail over to the next one."""
    global MAC
    h = {"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json", **(extra or {})}
    for attempt in range(len(MACS)):
        req = urllib.request.Request(MAC + path, data=body, method=method, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status, r.read()
        except urllib.error.HTTPError:
            raise
        except (urllib.error.URLError, OSError) as e:
            if attempt == len(MACS) - 1 or "timed out" in str(e) and path.startswith("/worker/next"):
                raise
            MAC = MACS[(MACS.index(MAC) + 1) % len(MACS)]
            print(f"mac unreachable, trying {MAC}", flush=True)


def render(pipe, job):
    refs = [Image.open(io.BytesIO(base64.b64decode(b))).convert("RGB") for b in job["images"]]
    use_lora(pipe, (job.get("extra") or {}).get("lora"))      # lab only: None for every app job
    t0 = time.time()
    with torch.inference_mode():
        embeds, _ = pipe.encode_prompt(job["prompt"], device=pipe._execution_device)
    t_enc = time.time() - t0
    out = []
    for seed in job["seeds"]:
        torch.cuda.reset_peak_memory_stats()
        t = time.time()
        # no reference images = text to image (lab: fictional test people and garments)
        img = pipe(**({"image": refs} if refs else {}), prompt_embeds=embeds, width=job["width"], height=job["height"],
                   num_inference_steps=job["steps"], guidance_scale=1.0,
                   generator=torch.Generator("cpu").manual_seed(seed)).images[0]
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=95)   # ~5x smaller than PNG to send; the Mac re-encodes the final image
        out.append({"seed": seed, "seconds": round(time.time() - t, 1),
                    "peak_vram_gb": round(torch.cuda.max_memory_allocated() / 2**30, 2),
                    "png_b64": base64.b64encode(buf.getvalue()).decode()})
    del refs
    return {"images": out, "worker": {"encode_s": round(t_enc, 1), "total_s": round(time.time() - t0, 1)}}


# ---- FASHN VTON 1.5: EVALUATION ONLY --------------------------------------------------------------------------------
# Code and weights are Apache-2.0, but it always runs fashn-human-parser, which inherits NVIDIA's SegFormer licence
# (research/evaluation only, no commercial use). So it lives in its own venv, is installed only when the Mac first asks
# for an evaluation job, runs in a separate process, and is never used for the app's try-ons.
FASHN_DIR = r"C:\istyles\fashn"
FASHN_PY = FASHN_DIR + r"\venv\Scripts\python.exe"
FASHN_CODE = "https://github.com/fashn-AI/fashn-vton-1.5/archive/194a30deb69ebf9acc445a13a8695a0d85aa16ea.zip"
FASHN_REV = "b56146615d758bcdfa0af3083b567c459ac8cde5"      # fashn-ai/fashn-vton-1.5 weights on the Hub
FASHN_RUNNER = r"""
import json, sys, time, torch
from PIL import Image
from fashn_vton import TryOnPipeline
t0 = time.time()
pipe = TryOnPipeline(weights_dir=sys.argv[1])          # loaded once; the worker stops this process when idle
from fashn_vton.pipeline import get_rf_schedule
import fashn_vton.tryon_mmdit as mmdit
CFG = {"steps": None, "sample_s": 0.0, "cache": 0, "sage": False, "compile": False, "notes": []}
_sdpa = mmdit._attn_processor
try:
    from sageattention import sageattn
except Exception as e:
    sageattn = None
    CFG["notes"].append("sageattention unavailable: " + repr(e)[:120])


def _attn(q, k, v):
    # SageAttention (8-bit attention) when switched on; PyTorch's attention otherwise or if it refuses the shape
    if CFG["sage"] and sageattn is not None:
        try:
            return sageattn(q, k, v, tensor_layout="HND", is_causal=False)
        except Exception as e:
            CFG["sage"] = False
            CFG["notes"].append("sage fell back: " + repr(e)[:160])
    return _sdpa(q, k, v)


mmdit._attn_processor = _attn
_eager_forward = pipe.tryon_model.forward
_compiled = {}


def _use_compile(on):
    m = pipe.tryon_model
    if not on:
        m.forward = _eager_forward
        return
    if "f" not in _compiled:
        try:
            _compiled["f"] = torch.compile(_eager_forward, dynamic=False)
        except Exception as e:
            CFG["notes"].append("compile unavailable: " + repr(e)[:160])
            m.forward = _eager_forward
            return
    m.forward = _compiled["f"]


@torch.inference_mode()
def fast_sample(*, ca_images, garment_images, person_poses, garment_poses, garment_categories, num_timesteps=30,
                time_shift_mu=1.5, guidance_scale=1.5, skip_cfg_last_n_steps=1, use_tqdm=False):
    # FASHN's own Euler sampler, except that guidance (two model passes per step) runs only for the first
    # CFG["steps"] steps; later steps take the conditional pass alone (half the work). None = original behaviour.
    t0 = time.time()
    m = pipe.tryon_model
    dtype, device, b = ca_images.dtype, ca_images.device, ca_images.shape[0]
    x = torch.randn((b, m.channels_in, *m.input_shape), dtype=dtype, device=device)
    ts = get_rf_schedule(num_steps=num_timesteps, mu=time_shift_mu)
    kw = {"person_poses": person_poses, "garment_poses": garment_poses, "ca_images": ca_images,
          "garment_images": garment_images, "garment_categories": garment_categories}
    cfg_until = num_timesteps - skip_cfg_last_n_steps if CFG["steps"] is None else min(CFG["steps"], num_timesteps)
    v, every = None, max(1, int(CFG["cache"] or 1))
    for i, (tc, tp) in enumerate(zip(ts[:-1], ts[1:])):
        tv = torch.full((b,), tc, dtype=dtype, device=device)
        if i < cfg_until:
            pr = m.forward_for_cfg(x, tv, **kw)
            v = pr["v_u"] + guidance_scale * (pr["v_c"] - pr["v_u"])
        elif v is not None and (i - cfg_until) % every:
            pass        # step caching: late steps change little, so reuse the previous step's velocity
        else:
            v = m.forward(x, tv, **kw)["x"]
        x = x + (tp - tc) * v
    x = x.to(dtype=torch.float).clamp_(-1.0, 1.0)
    from fashn_vton.pipeline import tensor_to_pil
    torch.cuda.synchronize()
    CFG["sample_s"] += time.time() - t0
    return [tensor_to_pil(img, unnormalize=True) for img in x]


pipe._sample = fast_sample
dev = {"cuda": torch.cuda.is_available(), "free_gb": round(torch.cuda.mem_get_info()[0] / 2**30, 2) if torch.cuda.is_available() else 0,
       "params": {k: str(next(m.parameters()).device) + "/" + str(next(m.parameters()).dtype)
                  for k, m in vars(pipe).items() if isinstance(m, torch.nn.Module)}}
print(json.dumps({"ready": True, "load_s": round(time.time() - t0, 1), "device": dev}), flush=True)
for line in sys.stdin:
    try:
        job = json.load(open(line.strip()))
        torch.cuda.reset_peak_memory_stats()
        acc = job.get("accel") or {}
        CFG.update(steps=job.get("cfg_steps"), sample_s=0.0, cache=int(acc.get("cache", 0)), sage=bool(acc.get("sage")),
                   notes=[n for n in CFG["notes"] if "unavailable" in n])
        _use_compile(bool(acc.get("compile")))
        person = Image.open(job["person"]).convert("RGB")
        passes = []
        for g in job["garments"]:      # one garment per call: chain them, each result is the next person image
            t = time.time()
            out = pipe(person_image=person, garment_image=Image.open(g["path"]).convert("RGB"), category=g["category"],
                       garment_photo_type=g.get("photo_type", "flat-lay"), num_timesteps=job.get("steps", 30),
                       seed=job.get("seed", 42))
            person = out.images[0].convert("RGB")
            passes.append({"category": g["category"], "seconds": round(time.time() - t, 1)})
        person.save(job["out"], "PNG")
        print(json.dumps({"passes": passes, "sampling_s": round(CFG["sample_s"], 1), "cfg_steps": job.get("cfg_steps"),
                          "accel": {**acc, "sage_used": CFG["sage"]}, "notes": CFG["notes"][-3:], "peak_vram_gb": round(torch.cuda.max_memory_allocated() / 2**30, 2),
                          "size": list(person.size)}), flush=True)
    except Exception as e:
        print(json.dumps({"error": repr(e)[-600:]}), flush=True)
"""
_fashn_state = {"status": "not installed"}


def _fashn_ready():
    return os.path.exists(FASHN_DIR + r"\ready")


def _fashn_install():
    import shutil, subprocess
    try:
        free = shutil.disk_usage("C:\\").free / 2**30
        log(f"fashn eval: installing (one time); python {sys.version.split()[0]}, {free:.0f} GB free on C:")
        if free < 15:
            raise RuntimeError(f"only {free:.0f} GB free on C:, need 15")
        os.makedirs(FASHN_DIR + r"\weights\dwpose", exist_ok=True)
        env = {**os.environ, "HF_HUB_OFFLINE": "0", "PIP_DISABLE_PIP_VERSION_CHECK": "1"}
        steps = [
            [sys.executable, "-c", "pass"] if os.path.exists(FASHN_PY) else [sys.executable, "-m", "venv", FASHN_DIR + r"\venv"],
            [FASHN_PY, "-m", "pip", "install", "-q", "torch==2.14.1+cu130", "torchvision",
             "--index-url", "https://download.pytorch.org/whl/cu130"],
            [FASHN_PY, "-m", "pip", "install", "-q", FASHN_CODE],
            [FASHN_PY, "-c", "from huggingface_hub import hf_hub_download as d; "
             f"d('fashn-ai/fashn-vton-1.5', 'model.safetensors', revision='{FASHN_REV}', local_dir=r'{FASHN_DIR}\\weights'); "
             f"[d('fashn-ai/DWPose', f, local_dir=r'{FASHN_DIR}\\weights\\dwpose') for f in ('yolox_l.onnx', 'dw-ll_ucoco_384.onnx')]; "
             "from fashn_human_parser import FashnHumanParser; FashnHumanParser(device='cpu')"],
        ]
        for n, cmd in enumerate(steps, 1):
            _fashn_state["status"] = f"installing step {n}/{len(steps)}"
            t = time.time()
            r = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=3600)
            log(f"fashn eval: step {n}/{len(steps)} exit {r.returncode} in {time.time() - t:.0f}s")
            if r.returncode:
                raise RuntimeError((r.stderr or r.stdout)[-600:])
        open(FASHN_DIR + r"\runner.py", "w").write(FASHN_RUNNER)
        open(FASHN_DIR + r"\ready", "w").write(time.strftime("%Y-%m-%d %H:%M"))
        _fashn_state["status"] = "ready"
        log("fashn eval: installed")
    except Exception as e:
        _fashn_state["status"] = "install failed"
        log(f"fashn eval: install failed: {str(e)[-600:]}")


FASHN_ACCEL_TEST = r"""
import torch, time
r = {}
try:
    f = torch.compile(lambda a, b: torch.nn.functional.gelu(a @ b) * 2)
    a = torch.randn(256, 256, device="cuda", dtype=torch.bfloat16)
    f(a, a); torch.cuda.synchronize(); r["compile"] = "ok"
except Exception as e:
    r["compile"] = repr(e)[:300]
try:
    from sageattention import sageattn
    q = torch.randn(1, 8, 1024, 128, device="cuda", dtype=torch.bfloat16)
    o = sageattn(q, q, q, tensor_layout="HND", is_causal=False)
    ref = torch.nn.functional.scaled_dot_product_attention(q, q, q)
    r["sage"] = "ok, max diff %.3f" % (o - ref).abs().max().item()
except Exception as e:
    r["sage"] = repr(e)[:300]
print(r)
"""


def _fashn_accel_install():
    import subprocess
    try:
        env = {**os.environ, "HF_HUB_OFFLINE": "0", "PIP_DISABLE_PIP_VERSION_CHECK": "1"}
        for n, cmd in enumerate([[FASHN_PY, "-m", "pip", "install", "-q", "triton-windows"],
                                 [FASHN_PY, "-m", "pip", "install", "-q", "sageattention==1.0.6"]], 1):
            _fashn_state["accel"] = f"installing {n}/2"
            t = time.time()
            r = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=1800)
            log(f"fashn accel: step {n}/2 exit {r.returncode} in {time.time() - t:.0f}s {(r.stderr or '')[-300:]}")
        open(FASHN_DIR + r"\accel_test.py", "w").write(FASHN_ACCEL_TEST)
        r = subprocess.run([FASHN_PY, FASHN_DIR + r"\accel_test.py"], env=env, capture_output=True, text=True, timeout=900)
        log(f"fashn accel: self-test {r.stdout.strip()[-400:]} {r.stderr.strip()[-300:] if r.returncode else ''}")
        open(FASHN_DIR + r"\accel.done", "w").write(time.strftime("%Y-%m-%d %H:%M"))
        _fashn_state["accel"] = "ready"
        if _fashn_proc["p"] is not None and _fashn_proc["p"].poll() is None:
            _fashn_proc["p"].kill(); _fashn_proc["p"] = None      # next job loads with the new libraries
    except Exception as e:
        _fashn_state["accel"] = "failed"
        log(f"fashn accel: install failed {repr(e)[-300:]}")


def fashn(job, pipe):
    """job: images[0] = person, images[1:] = garments; extra.garments = [{category, photo_type}], extra.steps/seed."""
    import subprocess, tempfile, threading
    if not _fashn_ready():
        if not _fashn_state["status"].startswith("installing"):
            _fashn_state["status"] = "installing"
            threading.Thread(target=_fashn_install, daemon=True).start()
        return {"error": f"fashn {_fashn_state['status']}"}
    if (job.get("extra") or {}).get("accel") and not os.path.exists(FASHN_DIR + r"\accel.done"):
        if not str(_fashn_state.get("accel", "")).startswith("installing"):
            _fashn_state["accel"] = "installing"
            threading.Thread(target=_fashn_accel_install, daemon=True).start()
        return {"error": f"fashn accel {_fashn_state['accel']}"}
    open(FASHN_DIR + r"\runner.py", "w").write(FASHN_RUNNER)
    ex = job.get("extra") or {}
    # give the GPU to the separate process: park the image pipeline's modules on the CPU while it runs
    parked = []
    for name in ("text_encoder", "transformer"):
        m = getattr(pipe, name, None)
        if m is not None and next(m.parameters()).device.type == "cuda":
            m.to("cpu"); parked.append(m)
    gc.collect(); torch.cuda.empty_cache()
    try:
        return _fashn_run(job, ex)
    finally:
        for m in parked:
            m.to("cuda")


_fashn_proc = {"p": None, "last": 0.0, "load_s": 0.0, "busy": False}
FASHN_IDLE_S = 900      # kept 15 min (a reload recompiles, ~4 min); the app's own jobs still unload it at once


def _fashn_proc_get():
    import subprocess, threading
    p = _fashn_proc["p"]
    if p is not None and p.poll() is None:
        return p
    p = subprocess.Popen([FASHN_PY, FASHN_DIR + r"\runner.py", FASHN_DIR + r"\weights"], stdin=subprocess.PIPE,
                         stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, env={**os.environ, "HF_HUB_OFFLINE": "1"})
    first = json.loads(p.stdout.readline() or '{"error": "runner did not start"}')
    if not first.get("ready"):
        p.kill(); raise RuntimeError(first)
    _fashn_proc.update(p=p, load_s=first["load_s"])
    log(f"fashn eval: model loaded in {first['load_s']}s (kept until {FASHN_IDLE_S}s idle) {json.dumps(first.get('device'))}")

    def reaper():
        while p.poll() is None:
            time.sleep(15)
            if not _fashn_proc["busy"] and time.time() - _fashn_proc["last"] > FASHN_IDLE_S:
                p.kill(); log("fashn eval: idle, model unloaded")
    threading.Thread(target=reaper, daemon=True).start()
    return p


def _fashn_run(job, ex):
    import tempfile
    with tempfile.TemporaryDirectory(dir=FASHN_DIR) as d:
        paths = []
        for k, b in enumerate(job["images"]):
            paths.append(os.path.join(d, f"{k}.png"))
            Image.open(io.BytesIO(base64.b64decode(b))).save(paths[-1])
        spec = {"person": paths[0], "out": os.path.join(d, "out.png"),
                "steps": int(ex.get("steps", 30)), "seed": int(ex.get("seed", 42)), "cfg_steps": ex.get("cfg_steps"),
                "accel": ex.get("accel") or {},
                "garments": [{"path": p, **g} for p, g in zip(paths[1:], ex.get("garments", []))]}
        json.dump(spec, open(os.path.join(d, "job.json"), "w"))
        t = time.time()
        cold = _fashn_proc["p"] is None or _fashn_proc["p"].poll() is not None
        p = _fashn_proc_get()
        _fashn_proc["busy"] = True
        try:
            p.stdin.write(os.path.join(d, "job.json") + "\n"); p.stdin.flush()
            stats = json.loads(p.stdout.readline() or '{"error": "runner exited"}')
        finally:
            _fashn_proc["busy"] = False
            _fashn_proc["last"] = time.time()
        if stats.get("error"):
            log(f"fashn eval failed: {stats['error']}")
            return {"error": "fashn failed"}
        buf = io.BytesIO()
        Image.open(spec["out"]).convert("RGB").save(buf, "JPEG", quality=95)
    stats.update(total_s=round(time.time() - t, 1), load_s=_fashn_proc["load_s"] if cold else 0.0)
    return {"images": [{"png_b64": base64.b64encode(buf.getvalue()).decode()}], "fashn": stats}

# ---- LAB: LoRA training (ai-toolkit, MIT) on FLUX.2 klein BASE 4B (Apache-2.0), and LoRAs at inference ------------
# Own venv, installed on the Mac's first "train" job. While a training run is alive the GPU belongs to it: every
# GPU job gets "busy: training" at once (the Mac reports the studio as busy) until the run ends or is stopped.
AITK_DIR = r"C:\istyles\aitk"
AITK_PY = AITK_DIR + r"\venv\Scripts\python.exe"
AITK_REV = "6eb28f05499e115caab83de46e65756d60bd3c00"          # ostris/ai-toolkit (MIT), 2026-12-23
AITK_CODE = f"https://github.com/ostris/ai-toolkit/archive/{AITK_REV}.zip"
BASE_REPO, BASE_REV = "black-forest-labs/FLUX.2-klein-base-4B", "a3b4f4849157f664bdbc776fd7453c2783562f4d"
_train = {"status": "not installed", "p": None, "name": None, "log": [], "started": 0.0}


def _aitk_ready():
    return os.path.exists(AITK_DIR + r"\ready")


def _aitk_install():
    import shutil, subprocess, zipfile
    try:
        free = shutil.disk_usage("C:\\").free / 2**30
        log(f"train: installing ai-toolkit (one time); {free:.0f} GB free on C:")
        if free < 40:
            raise RuntimeError(f"only {free:.0f} GB free on C:, need 40")
        os.makedirs(AITK_DIR, exist_ok=True)
        env = {**os.environ, "HF_HUB_OFFLINE": "0", "PIP_DISABLE_PIP_VERSION_CHECK": "1", "HF_HUB_DISABLE_TELEMETRY": "1"}
        code = AITK_DIR + r"\code"
        if not os.path.exists(code + r"\run.py"):
            z = AITK_DIR + r"\aitk.zip"
            urllib.request.urlretrieve(AITK_CODE, z)
            with zipfile.ZipFile(z) as f:
                f.extractall(AITK_DIR + r"\tmp")
            inner = os.path.join(AITK_DIR, "tmp", os.listdir(AITK_DIR + r"\tmp")[0])
            shutil.move(inner, code)
            shutil.rmtree(AITK_DIR + r"\tmp", ignore_errors=True)
            os.remove(z)
        steps = [
            [sys.executable, "-c", "pass"] if os.path.exists(AITK_PY) else [sys.executable, "-m", "venv", AITK_DIR + r"\venv"],
            [AITK_PY, "-m", "pip", "install", "-q", "torch==2.14.1+cu130", "torchvision", "--index-url",
             "https://download.pytorch.org/whl/cu130"],
            [AITK_PY, "-m", "pip", "install", "-q", "-r", code + r"\requirements.txt"],
            [AITK_PY, "-c", "from huggingface_hub import snapshot_download as s; "
             f"s('{BASE_REPO}', revision='{BASE_REV}', allow_patterns=['flux-2-klein-base-4b.safetensors', '*.json', '*.md']); "
             "s('Qwen/Qwen3-4B'); s('ai-toolkit/flux2_vae')"],
        ]
        for n, cmd in enumerate(steps, 1):
            _train["status"] = f"installing step {n}/{len(steps)}"
            t = time.time()
            r = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=7200, cwd=code)
            log(f"train: install step {n}/{len(steps)} exit {r.returncode} in {time.time() - t:.0f}s {(r.stderr or '')[-300:] if r.returncode else ''}")
            if r.returncode:
                raise RuntimeError((r.stderr or r.stdout)[-600:])
        open(AITK_DIR + r"\ready", "w").write(time.strftime("%Y-%m-%d %H:%M"))
        _train["status"] = "ready"
        log("train: ai-toolkit installed")
    except Exception as e:
        _train["status"] = "install failed"
        log(f"train: install failed: {str(e)[-600:]}")


def training() -> bool:
    p = _train["p"]
    return p is not None and p.poll() is None


def _safe_name(s):
    import re
    if not re.fullmatch(r"[A-Za-z0-9_\-]{1,40}", s or ""):
        raise ValueError("bad name")
    return s


def train_start(job, extras):
    """extra: name, config (YAML text, dataset paths relative to the run folder), files (list of 'sub/file.ext'),
    fetched from the Mac at /pc/lab/<name>/<file>."""
    import re, subprocess, threading
    if not _aitk_ready():
        if not _train["status"].startswith("installing"):
            _train["status"] = "installing"
            threading.Thread(target=_aitk_install, daemon=True).start()
        return {"error": f"train {_train['status']}"}
    if training():
        return {"error": f"already training {_train['name']}"}
    ex = job.get("extra") or {}
    name = _safe_name(ex.get("name"))
    run = os.path.join(AITK_DIR, "runs", name)
    for f in ex.get("files", []):
        if not re.fullmatch(r"[A-Za-z0-9_\-]{1,40}/[A-Za-z0-9_\-.]{1,80}", f) or ".." in f:
            return {"error": f"bad file {f}"}
        dst = os.path.join(run, *f.split("/"))
        if os.path.exists(dst):
            continue
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        urllib.request.urlretrieve(f"{MAC}/pc/lab/{name}/{f}", dst)
    cfg = ex["config"].replace("{RUN}", run.replace("\\", "/"))
    open(os.path.join(run, "config.yaml"), "w").write(cfg)
    if extras.seg is not None:
        extras.seg.to("cpu")            # the run gets the whole GPU
    gc.collect(); torch.cuda.empty_cache()
    env = {**os.environ, "HF_HUB_OFFLINE": "1", "PYTHONUNBUFFERED": "1", "PYTORCH_CUDA_ALLOC_CONF": "expandable_segments:True"}
    out = open(os.path.join(run, "train.log"), "ab")
    p = subprocess.Popen([AITK_PY, "run.py", os.path.join(run, "config.yaml")], cwd=AITK_DIR + r"\code",
                         stdout=out, stderr=subprocess.STDOUT, env=env)
    _train.update(p=p, name=name, started=time.time())
    log(f"train: {name} started (pid {p.pid})")

    def watch():
        last = 0
        while p.poll() is None:
            time.sleep(60)
            tail = _tail(os.path.join(run, "train.log"))
            if time.time() - last > 300:
                log(f"train: {name} {tail[-1][:200] if tail else ''}")
                last = time.time()
        log(f"train: {name} ended with exit {p.returncode}: {' | '.join(_tail(os.path.join(run, 'train.log'))[-3:])[:600]}")
        if extras.seg is not None:
            extras.seg.to("cuda")
    threading.Thread(target=watch, daemon=True).start()
    return {"started": name}


def _tail(path, n=12):
    try:
        with open(path, "rb") as f:
            f.seek(0, 2); size = f.tell(); f.seek(max(0, size - 20000))
            text = f.read().decode("utf-8", "replace").replace("\r", "\n")
        return [l.strip() for l in text.split("\n") if l.strip()][-n:]
    except OSError:
        return []


def train_status(job):
    ex = job.get("extra") or {}
    name = _safe_name(ex.get("name") or _train["name"] or "none")
    run = os.path.join(AITK_DIR, "runs", name)
    outs = []
    for root, _, files in os.walk(os.path.join(run, "output")):
        outs += [os.path.relpath(os.path.join(root, f), run).replace("\\", "/") for f in files if f.endswith(".safetensors")]
    samples = []
    for root, _, files in os.walk(os.path.join(run, "output")):
        samples += [os.path.relpath(os.path.join(root, f), run).replace("\\", "/") for f in files if f.endswith((".jpg", ".png"))]
    return {"status": _train["status"] if not _aitk_ready() else ("training" if training() and _train["name"] == name else "idle"),
            "name": name, "elapsed_s": round(time.time() - _train["started"]) if training() else None,
            "log": _tail(os.path.join(run, "train.log")), "outputs": sorted(outs), "samples": sorted(samples)[-12:],
            "gpu_free_gb": round(torch.cuda.mem_get_info()[0] / 2**30, 2)}


def train_fetch(job):
    ex = job.get("extra") or {}
    name = _safe_name(ex.get("name"))
    rel = ex.get("file", "")
    if ".." in rel or rel.startswith(("/", "\\")):
        return {"error": "bad file"}
    path = os.path.join(AITK_DIR, "runs", name, *rel.split("/"))
    data = open(path, "rb").read()
    if len(data) > 70 * 2**20:
        return {"error": "file too large"}
    return {"file": rel, "b64": base64.b64encode(data).decode(), "bytes": len(data)}


def train_stop(job):
    if training():
        _train["p"].kill()
        return {"stopped": _train["name"]}
    return {"stopped": None}


_lora = {"loaded": set(), "active": None}


def use_lora(pipe, spec):
    """spec: None (plain model) or {"name": run, "file": "output/x/x.safetensors", "scale": 1.0}: a LoRA trained here."""
    if not spec:
        if _lora["active"] is not None:
            pipe.disable_lora()
            _lora["active"] = None
        return
    name, rel = _safe_name(spec["name"]), spec["file"]
    if ".." in rel:
        raise ValueError("bad lora file")
    try:
        import peft  # noqa: F401  (diffusers loads LoRAs through it)
    except ImportError:
        import subprocess
        log("lora: installing peft (one time)")
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--disable-pip-version-check", "peft==0.22.0"],
                       capture_output=True, text=True, timeout=900)
    key = (name + "_" + os.path.basename(rel).replace(".safetensors", "")).replace("-", "_").replace(".", "_")
    if key not in _lora["loaded"]:
        pipe.load_lora_weights(os.path.join(AITK_DIR, "runs", name, *rel.split("/")), adapter_name=key)
        _lora["loaded"].add(key)
    pipe.enable_lora()
    pipe.set_adapters([key], adapter_weights=[float(spec.get("scale", 1.0))])
    _lora["active"] = key


def no_quick_edit():
    """A click in the console window (QuickEdit "Select" mode) blocks every print, so the worker froze mid-job until
    Escape was pressed (2026-12-24, 16:37-16:59). The console's QuickEdit is switched off for this window."""
    if os.name != "nt":
        return
    try:
        import ctypes
        k = ctypes.windll.kernel32
        h = k.GetStdHandle(-10)                                  # STD_INPUT_HANDLE
        mode = ctypes.c_uint32()
        if k.GetConsoleMode(h, ctypes.byref(mode)):
            k.SetConsoleMode(h, (mode.value & ~0x0040) | 0x0080)    # QuickEdit off, extended flags on
    except Exception:
        pass


def main():
    no_quick_edit()
    pipe = load()
    extras = Extras()
    caps = extras.load()
    log(f"capabilities: {', '.join(caps)} (code {CODE})")
    meta = info("resident" if getattr(pipe, "resident", False) else "cpu-offload", caps)
    backoff = 1
    while True:
        try:
            code, body = http("GET", "/worker/next?wait=25", timeout=45, extra={"X-Worker-Info": meta})
            backoff = 1
            if code == 204 or not body:
                continue
            job = json.loads(body)
            if job.get("restart"):
                log("new worker code on the Mac: restarting")
                sys.exit(0)
            t0 = time.time()
            if job["kind"] != "fashn" and _fashn_proc["p"] is not None and _fashn_proc["p"].poll() is None:
                _fashn_proc["p"].kill(); _fashn_proc["p"] = None    # the app's jobs always get the whole GPU
                log("fashn eval: unloaded for an app job")
            try:
                if job["kind"] == "train":
                    res = train_start(job, extras)
                    log(f"job {job['id']} train: {json.dumps(res)[:300]}")
                elif job["kind"] == "train_status":
                    res = train_status(job)
                elif job["kind"] == "train_fetch":
                    res = train_fetch(job)
                elif job["kind"] == "train_stop":
                    res = train_stop(job)
                    log(f"train: stopped {res}")
                elif training():
                    res = {"error": "busy: training"}     # the run has the GPU; the Mac reports the studio as busy
                elif job["kind"] == "segment":
                    res = extras.segment(Image.open(io.BytesIO(base64.b64decode(job["images"][0]))))
                    log(f"job {job['id']} segment {time.time() - t0:.1f}s")
                elif job["kind"] == "chat":
                    res = extras.describe(None, job["prompt"], (job.get("extra") or {}).get("max_new_tokens", 300), pipe)
                    log(f"job {job['id']} chat {time.time() - t0:.1f}s")
                elif job["kind"] == "fashn":
                    # fair evaluation: hand FASHN the whole GPU (cutout model to RAM), then take it back
                    if extras.seg is not None:
                        extras.seg.to("cpu")
                    gc.collect(); torch.cuda.empty_cache()
                    log(f"fashn eval: worker holds {torch.cuda.memory_reserved() / 2**30:.2f} GB, "
                        f"GPU free {torch.cuda.mem_get_info()[0] / 2**30:.2f} GB")
                    try:
                        res = fashn(job, pipe)
                    finally:
                        if extras.seg is not None:
                            extras.seg.to("cuda")
                    log(f"job {job['id']} fashn {time.time() - t0:.1f}s " + json.dumps(res.get("fashn") or res.get("error")))
                elif job["kind"] == "describe":
                    res = extras.describe(Image.open(io.BytesIO(base64.b64decode(job["images"][0]))).convert("RGB"),
                                          job["prompt"], (job.get("extra") or {}).get("max_new_tokens", 300), pipe)
                    log(f"job {job['id']} describe {time.time() - t0:.1f}s")
                else:
                    log(f"job {job['id']} {job['kind']} {len(job['images'])} refs {job['width']}x{job['height']} seeds {job['seeds']}")
                    res = render(pipe, job)
                    log(f"job {job['id']} done: " + ", ".join(f"{i['seconds']}s" for i in res["images"]) +
                        f" (encode {res['worker']['encode_s']}s, peak {max(i['peak_vram_gb'] for i in res['images'])} GB)")
            except torch.cuda.OutOfMemoryError:
                res = {"error": "GPU out of memory"}
                log(f"job {job['id']} out of memory")
            except Exception as e:
                res = {"error": type(e).__name__}
                log(f"job {job['id']} failed: {traceback.format_exc()[-800:]}")
            finally:
                job = job if isinstance(job, dict) else {}
                gc.collect()
                torch.cuda.empty_cache()
            http("POST", f"/worker/result/{job['id']}", json.dumps(res).encode(), timeout=60)
            del res
        except urllib.error.HTTPError as e:
            log(f"mac answered {e.code}; retrying in {backoff}s")
            if e.code == 401:
                sys.exit("worker token rejected")
            time.sleep(backoff); backoff = min(backoff * 2, 30)
        except Exception as e:
            print(f"mac unreachable ({type(e).__name__}); retrying in {backoff}s", flush=True)
            time.sleep(backoff); backoff = min(backoff * 2, 30)


if __name__ == "__main__":
    main()
