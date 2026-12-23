"""I Styles render worker for the home PC (Windows, NVIDIA GPU). FLUX.2 klein 4B (Apache-2.0), 4-bit NF4.

Loads the model once and keeps it warm, long-polls the Mac for jobs (outbound only: no open port on this PC),
renders, posts the images back. Inputs live in memory only; nothing is written to disk.
Env: RENDER_MAC (default http://192.168.1.9), RENDER_WORKER_TOKEN (or C:\\istyles\\worker.env).
"""
import base64
import gc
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

MAC = os.environ.get("RENDER_MAC", "http://192.168.1.9")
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
    pipe.enable_model_cpu_offload()   # 8 GB card: the text encoder and transformer take turns on the GPU
    pipe.set_progress_bar_config(disable=True)
    log(f"model loaded in {time.time() - t0:.0f}s on {torch.cuda.get_device_name(0)}")
    return pipe


def info(mode):
    p = torch.cuda.get_device_properties(0)
    return json.dumps({"gpu": p.name, "vram_gb": round(p.total_memory / 2**30, 1), "model": "FLUX.2-klein-4B nf4",
                       "revision": REV[:8], "mode": mode})


def http(method, path, body=None, timeout=40, extra=None):
    h = {"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json", **(extra or {})}
    req = urllib.request.Request(MAC + path, data=body, method=method, headers=h)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read()


def render(pipe, job):
    refs = [Image.open(io.BytesIO(base64.b64decode(b))).convert("RGB") for b in job["images"]]
    t0 = time.time()
    with torch.inference_mode():
        embeds, _ = pipe.encode_prompt(job["prompt"], device=pipe._execution_device)
    t_enc = time.time() - t0
    out = []
    for seed in job["seeds"]:
        torch.cuda.reset_peak_memory_stats()
        t = time.time()
        img = pipe(image=refs, prompt_embeds=embeds, width=job["width"], height=job["height"],
                   num_inference_steps=job["steps"], guidance_scale=1.0,
                   generator=torch.Generator("cpu").manual_seed(seed)).images[0]
        buf = io.BytesIO()
        img.save(buf, "PNG")
        out.append({"seed": seed, "seconds": round(time.time() - t, 1),
                    "peak_vram_gb": round(torch.cuda.max_memory_allocated() / 2**30, 2),
                    "png_b64": base64.b64encode(buf.getvalue()).decode()})
    del refs
    return {"images": out, "worker": {"encode_s": round(t_enc, 1), "total_s": round(time.time() - t0, 1)}}


def main():
    pipe = load()
    meta = info("cpu-offload")
    backoff = 1
    while True:
        try:
            code, body = http("GET", "/worker/next?wait=25", timeout=45, extra={"X-Worker-Info": meta})
            backoff = 1
            if code == 204 or not body:
                continue
            job = json.loads(body)
            log(f"job {job['id']} {job['kind']} {len(job['images'])} refs {job['width']}x{job['height']} seeds {job['seeds']}")
            try:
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
