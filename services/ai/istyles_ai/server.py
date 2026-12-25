"""Local AI service. Binds to loopback only. Never logs image content."""
from __future__ import annotations
import asyncio
import base64
import io
import os
import time

import psutil
from PIL import Image
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

from . import providers  # noqa: F401  (loads services/ai/.env before anything reads the environment)
from . import garment, models, render, tryon

MAX_BYTES = 15 * 1024 * 1024
app = FastAPI(title="I Styles local AI", version="0.1.0")
app.include_router(render.router)
from . import lab_api  # noqa: E402  (lab: LoRA training on the PC, this machine only)
app.include_router(lab_api.router)
_sem = asyncio.Semaphore(int(os.environ.get("AI_CONCURRENCY", "1")))  # one heavy job at a time on the Mac


async def _heavy(fn):
    """Run in a thread. When the PC GPU does the heavy part, requests run in parallel (the PC queues its own
    jobs); only the Mac's local fallback models are limited to one at a time (16 GB of shared memory)."""
    from . import gpu
    if gpu.available("segment"):
        return await asyncio.to_thread(fn)
    async with _sem:
        return await asyncio.to_thread(fn)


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
    return await _heavy(lambda: garment_ai.analyze(img))


@app.post("/garment/cutout")
async def garment_cutout(image: UploadFile = File(...)):
    """The item alone on transparency: RGBA PNG, the same size as the photo (not cropped), alpha = the soft BiRefNet
    mask. PC GPU when online, else BiRefNet on this Mac; X-Cutout-Source says which. 422 when no item is found."""
    from . import garment_ai
    try:
        img = garment.load(await read(image))
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(400, "invalid image")

    def work():
        t = time.time()
        try:
            rgba, src = garment_ai.cutout_rgba(img)
        except garment_ai.NoItem:
            return None, "", 0.0
        buf = io.BytesIO()
        rgba.save(buf, "PNG", compress_level=3)   # level 3: half the encode time of the default (6) for ~13% more bytes (12 MP, measured)
        return buf.getvalue(), src, time.time() - t
    png, src, secs = await _heavy(work)
    if png is None:
        raise HTTPException(422, "no item found in the photo")
    return Response(png, media_type="image/png", headers={"X-Cutout-Source": src, "X-Elapsed-S": f"{secs:.2f}"})


@app.post("/garment/front")
async def garment_front(image: UploadFile = File(...), kind: str = Form(...)):
    """Front view of a soft garment worn by an invisible mannequin, for the mannequin's shells: RGBA PNG (BiRefNet
    alpha) at the generated size, portrait 2:3. Nano Banana, one paid request per photo and kind, then cached.
    Garment photos only: 422 when the photo shows a person (nothing is sent). 503 when no image provider is available
    (off, spending cap). Headers: X-Front-Source, X-Cost-USD (0 when cached), X-Cached."""
    from . import cache, garment_ai
    if kind not in garment_ai.FRONT_KINDS:
        raise HTTPException(422, f"kind must be one of {', '.join(garment_ai.FRONT_KINDS)} (shoes and bags: use /garment/cutout)")
    data = await read(image)
    try:
        img = garment.load(data)
    except Exception:
        raise HTTPException(400, "invalid image")
    ckey = cache.key("garment-front", data, kind, garment_ai.FRONT_PROMPT)
    hit = cache.RESULTS.get(ckey)
    if hit is not None:
        return Response(hit[0], media_type="image/png", headers={"X-Front-Source": hit[1], "X-Cost-USD": "0", "X-Cached": "1"})

    def work():
        if garment_ai.shows_person(img):
            return 422, "the photo shows a person: front views are made from garment-only photos", {}
        try:
            rgba, meta = garment_ai.front_view(img)
        except garment_ai.NoFront as e:
            return 503, f"no image provider for the front view ({e})", {}
        if rgba is None:
            return 502, "the generated front view had no garment in it", meta
        buf = io.BytesIO()
        rgba.save(buf, "PNG", compress_level=3)
        return 200, buf.getvalue(), meta
    code, body, meta = await _heavy(work)
    cost = {"X-Cost-USD": f"{meta.get('usd', 0.0):.4f}"}
    if code != 200:
        raise HTTPException(code, body, headers=cost if meta else None)
    src = f"{meta['model']} ({meta['provider']})"
    cache.RESULTS.put(ckey, (body, src))
    return Response(body, media_type="image/png", headers={"X-Front-Source": src, "X-Cached": "0", **cost})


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
    return await _heavy(work)


class _StylistItem(BaseModel):
    name: str = Field("", max_length=120)
    category: str | None = Field(None, max_length=40)
    colors: list[str] = Field(default_factory=list, max_length=6)
    formality: str | None = Field(None, max_length=30)
    warmth: str | None = Field(None, max_length=20)


class _StylistLook(BaseModel):
    id: str = Field(..., max_length=80)
    items: list[_StylistItem] = Field(..., min_length=1, max_length=8)
    notes: str = Field("", max_length=300)


class _Weather(BaseModel):
    temp_c: float | None = Field(None, ge=-60, le=60)
    condition: str | None = Field(None, max_length=40)


class _StylistReq(BaseModel):
    looks: list[_StylistLook] = Field(..., min_length=1, max_length=10)
    occasion: str | None = Field(None, max_length=60)
    season: str | None = Field(None, max_length=20)
    weather: _Weather | None = None


class _WardrobeItem(BaseModel):
    id: str = Field(max_length=64)
    name: str = Field("", max_length=120)
    category: str | None = Field(None, max_length=30)
    colors: list[str] = Field(default_factory=list, max_length=4)
    formality: str | None = Field(None, max_length=20)
    warmth: str | None = Field(None, max_length=10)


class _RecommendReq(BaseModel):
    items: list[_WardrobeItem] = Field(min_length=2, max_length=200)
    count: int = Field(3, ge=1, le=10)
    occasion: str | None = Field(None, max_length=60)
    season: str | None = Field(None, max_length=12)
    weather: _Weather | None = None
    styles: list[str] = Field(default_factory=list, max_length=10)
    favoriteColors: list[str] = Field(default_factory=list, max_length=10)
    avoidColors: list[str] = Field(default_factory=list, max_length=10)


@app.post("/stylist/recommend")
async def stylist_recommend(b: _RecommendReq):
    """Outfit picks + one sentence each from AI_RECOMMEND (text only, never photos). Empty when no provider answered:
    the API then uses its own rules."""
    from . import stylist
    return await asyncio.to_thread(stylist.recommend, [i.model_dump() for i in b.items], b.count, b.occasion, b.season,
                                   b.weather.model_dump() if b.weather else None, b.styles, b.favoriteColors, b.avoidColors)


@app.get("/ai/providers")
async def ai_providers():
    """Which provider each AI task uses now, and per-provider health, latency and consumption."""
    from . import providers
    return providers.status()


@app.post("/stylist/reasons")
async def stylist_reasons(b: _StylistReq):
    """One natural sentence per look from the local model on the PC (cached). Missing looks mean: keep your own
    reason (PC offline or the model's answer was unusable for that look)."""
    from . import stylist
    looks = [lk.model_dump() for lk in b.looks]
    return await asyncio.to_thread(stylist.reasons, looks, b.occasion, b.season,
                                   b.weather.model_dump() if b.weather else None)


@app.post("/garment/catalog")
async def catalog(image: UploadFile = File(...), what: str = Form("")):
    """Clean product photo of the item (cached per photo). PC GPU: item isolated (BiRefNet), redrawn as a studio product shot (FLUX.2 klein 4B). PC offline: the local cutout on a plain background."""
    data = await read(image)
    from . import cache
    from .render import _mime
    ckey = cache.key("catalog-rgba", data, what)   # v2: transparent output; old opaque entries no longer match
    hit = cache.RESULTS.get(ckey)
    if hit is not None:
        return Response(hit[0], media_type=_mime(hit[0]), headers={"X-Source": hit[1], "X-Cached": "1"})

    def work():
        from . import garment_ai, gpu, outfit_prompt, providers
        from .render import BROKER, Job
        import secrets as _s
        img = garment_ai.prepare(garment.load(data))
        mask, _ = garment_ai.item_mask(img)                 # PC GPU, else BiRefNet on this Mac
        item = garment_ai.isolate(img, mask)
        name = what or garment_ai.product_words(garment_ai.describe_item(item)[0])
        prompt = outfit_prompt.product(outfit_prompt.clean_name(name))

        def flux() -> bytes | None:
            if not gpu.available("generate"):
                return None
            job = Job(_s.token_hex(8), "product", prompt, [gpu._jpeg(item, 768)], 768, 960, 4, [1])  # 13 s measured
            res = BROKER.run_sync(job, 120)
            return base64.b64decode(res["images"][0]["png_b64"])

        # AI_PRODUCT_PHOTO: ONE image request per piece (Nano Banana when enabled and under the spending cap, else
        # FLUX.2 klein on the PC). No paid second opinion and no automatic second generation: when the user wants a
        # different picture they ask for a change (/render/edit), which is also one request.
        try:
            out, meta = providers.image_task("product_photo", prompt, [item], local=flux)
        except Exception:
            out, meta = None, {}
        if out:
            shot = Image.open(io.BytesIO(out)).convert("RGB")
            src = "flux2-klein-4b (PC GPU)" if meta.get("provider") == "local" else f"{meta.get('model')} ({meta.get('provider')})"
            cut = garment_ai.transparent(shot, garment_ai.item_mask(shot)[0])   # never an opaque studio box
            if cut is not None:
                buf = io.BytesIO()
                cut.save(buf, "WEBP", quality=90, alpha_quality=100, method=4)
                return buf.getvalue(), src
            print(f"catalog: {src} shot not used: no cutout", flush=True)
        return garment.catalog(data, garment.default_mask_fn()), "local cutout"
    png, src = await _heavy(work)
    if src != "local cutout":
        cache.RESULTS.put(ckey, (png, src))
    return Response(png, media_type=_mime(png), headers={"X-Source": src})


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
