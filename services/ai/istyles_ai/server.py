"""Local AI service. Binds to loopback only. Never logs image content."""
from __future__ import annotations
import asyncio
import base64
import io
import os
import time

import psutil
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import Response

from . import garment, models, render, tryon

MAX_BYTES = 15 * 1024 * 1024
app = FastAPI(title="I Styles local AI", version="0.1.0")
app.include_router(render.router)
_sem = asyncio.Semaphore(int(os.environ.get("AI_CONCURRENCY", "1")))  # one heavy job at a time


async def read(f: UploadFile) -> bytes:
    data = await f.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "image too large")
    return data


@app.get("/health")
def health():
    return {"status": "ok", **models.status(), "rss_mb": round(psutil.Process().memory_info().rss / 1e6)}


@app.post("/garment/analyze")
async def analyze(image: UploadFile = File(...)):
    """Name, category, colours, pattern and details. PC GPU (BiRefNet + Qwen3-VL-2B) when online."""
    from . import garment_ai
    try:
        img = garment.load(await read(image))
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(400, "invalid image")
    async with _sem:
        return await asyncio.to_thread(garment_ai.analyze, img)


@app.post("/garment/check-photo")
async def garment_check_photo(image: UploadFile = File(...)):
    """Local check of a garment photo before analysis: {usable, reasons, retake_advice}."""
    from . import garment_check
    try:
        img = garment.load(await read(image))
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(400, "invalid image")
    from . import garment_ai

    def work():
        return garment_check.check(img, mask_fn=lambda im: garment_ai.item_mask(im)[0])
    async with _sem:
        return await asyncio.to_thread(work)


@app.post("/garment/catalog")
async def catalog(image: UploadFile = File(...), what: str = Form("")):
    """Clean product photo of the item. PC GPU: item isolated (BiRefNet), named (Qwen3-VL) if `what` is not given,
    redrawn as a studio product shot (FLUX.2 klein 4B). PC offline: the local cutout on a plain background."""
    data = await read(image)

    def work():
        from . import garment_ai, gpu, outfit_prompt
        from .render import BROKER, Job
        import secrets as _s
        if gpu.available("segment") and gpu.available("generate"):
            img = garment.load(data)
            img.thumbnail((2048, 2048))
            mask, _ = garment_ai.item_mask(img)
            item = garment_ai.isolate(img, mask)
            name = what
            if not name:
                d = garment_ai.parse(gpu.describe(item, garment_ai.PROMPT)) or {}
                name = d.get("type") and f"{' '.join(d.get('colors', [])[:1])} {d['type']}".strip() or "garment"
            job = Job(_s.token_hex(8), "product", outfit_prompt.product(outfit_prompt.clean_name(name)),
                      [gpu._jpeg(item, 1024)], 896, 1120, 4, [1])
            try:
                res = BROKER.run_sync(job, 120)
                return base64.b64decode(res["images"][0]["png_b64"]), "flux2-klein-4b (PC GPU)"
            except Exception:
                pass
        return garment.catalog(data, garment.default_mask_fn()), "local cutout"
    async with _sem:
        png, src = await asyncio.to_thread(work)
    return Response(png, media_type="image/png", headers={"X-Source": src})


@app.post("/tryon")
async def tryon_endpoint(person: UploadFile = File(...), garment_image: UploadFile = File(...),
                         category: str = Form("")):
    if category not in tryon.CATEGORY:
        raise HTTPException(422, f"unsupported garment category: {category or 'none'}")
    if not os.path.exists(os.path.join(tryon.WEIGHTS, "model.safetensors")):
        raise HTTPException(503, "try-on weights not installed")
    try:
        p_img, g_img = garment.load(await read(person)), garment.load(await read(garment_image))
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(400, "invalid image")
    async with _sem:  # one heavy job at a time; a cancelled caller cannot interrupt a running diffusion loop
        def work():
            pipe = models.get("fashn-vton", lambda: tryon.build(dtype=os.environ.get("TRYON_DTYPE", "bf16")))
            return tryon.run(pipe, p_img, g_img, category)[0]
        t = time.time()
        img = await asyncio.to_thread(work)
    buf = io.BytesIO(); img.save(buf, "PNG")
    return Response(buf.getvalue(), media_type="image/png",
                    headers={"X-Model": tryon.MODEL_ID, "X-Elapsed-S": f"{time.time() - t:.1f}"})
