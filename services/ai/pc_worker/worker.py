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
        img.save(buf, "JPEG", quality=95)   # ~5x smaller than PNG to send; the Mac re-encodes the final image
        out.append({"seed": seed, "seconds": round(time.time() - t, 1),
                    "peak_vram_gb": round(torch.cuda.max_memory_allocated() / 2**30, 2),
                    "png_b64": base64.b64encode(buf.getvalue()).decode()})
    del refs
    return {"images": out, "worker": {"encode_s": round(t_enc, 1), "total_s": round(time.time() - t0, 1)}}


def main():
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
            try:
                if job["kind"] == "segment":
                    res = extras.segment(Image.open(io.BytesIO(base64.b64decode(job["images"][0]))))
                    log(f"job {job['id']} segment {time.time() - t0:.1f}s")
                elif job["kind"] == "chat":
                    res = extras.describe(None, job["prompt"], (job.get("extra") or {}).get("max_new_tokens", 300), pipe)
                    log(f"job {job['id']} chat {time.time() - t0:.1f}s")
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
