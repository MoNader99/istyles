"""Render broker: GPU image generation runs on a LAN worker (the home PC, FLUX.2 klein 4B, Apache-2.0).

Clients (the local API, scripts) call /render/* on this loopback-only service and wait for the result.
The worker long-polls /worker/* through the LAN gateway with a bearer token; it never needs an open port.
Images (including body photos) are held in memory only, never written to disk here, and dropped after delivery.
"""
from __future__ import annotations
import asyncio
import base64
import hmac
import io
import json
import re
import os
import secrets
import time
from dataclasses import dataclass, field

from fastapi import APIRouter, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from PIL import Image, ImageOps

from . import cache, outfit_prompt

router = APIRouter()
MAX_BYTES = 15 * 1024 * 1024
JOB_TIMEOUT_S = float(os.environ.get("RENDER_JOB_TIMEOUT_S", "300"))
TRYON_MAX_TRIES = max(1, min(int(os.environ.get("TRYON_MAX_TRIES", "4")), 6))   # versions drawn until one passes every check
DISCLAIMER = "AI illustration of the outfit. Not a fit or size preview."


@dataclass
class Job:
    id: str
    kind: str
    prompt: str
    images: list[bytes]
    width: int = 0
    height: int = 0
    steps: int = 0
    seeds: list[int] = field(default_factory=list)
    extra: dict = field(default_factory=dict)
    created: float = field(default_factory=time.time)
    done: asyncio.Event = field(default_factory=asyncio.Event)
    result: dict | None = None
    taken: bool = False
    timeout: float = 0.0                    # 0 = JOB_TIMEOUT_S


class Broker:
    def __init__(self):
        self.queue: asyncio.Queue[Job] = asyncio.Queue()
        self.jobs: dict[str, Job] = {}
        self.worker_seen = 0.0
        self.worker_info: dict = {}
        self.loop: asyncio.AbstractEventLoop | None = None

    def online(self) -> bool:
        return bool(self.worker_seen) and time.time() - self.worker_seen < 45

    def run_sync(self, job: Job, timeout: float | None = None) -> dict:
        """For worker threads (asyncio.to_thread): run a job on the service's event loop and wait."""
        if self.loop is None:
            raise HTTPException(503, "render worker is offline")
        fut = asyncio.run_coroutine_threadsafe(self.run(job), self.loop)
        return fut.result((timeout or job.timeout or JOB_TIMEOUT_S) + 5)

    def submit(self, job: Job) -> Job:
        self.jobs[job.id] = job
        self.queue.put_nowait(job)
        return job

    async def run(self, job: Job) -> dict:
        self.loop = asyncio.get_running_loop()
        self.submit(job)
        try:
            await asyncio.wait_for(job.done.wait(), job.timeout or JOB_TIMEOUT_S)
        except asyncio.TimeoutError:
            raise HTTPException(504, "render worker did not answer in time" if job.taken else "render worker is offline")
        finally:
            self.jobs.pop(job.id, None)
        if job.result.get("error"):
            raise HTTPException(502, f"render failed: {job.result['error']}")
        return job.result

    async def next(self, wait: float) -> Job | None:
        self.loop = asyncio.get_running_loop()
        deadline = time.time() + wait
        while True:
            self.worker_seen = time.time()
            remaining = deadline - time.time()
            if remaining <= 0:
                return None
            try:
                job = await asyncio.wait_for(self.queue.get(), min(remaining, 5))
            except asyncio.TimeoutError:
                continue
            if job.id in self.jobs and not job.done.is_set():  # skip jobs whose caller already gave up
                job.taken = True
                return job


BROKER = Broker()


def _worker_auth(authorization: str | None):
    token = os.environ.get("RENDER_WORKER_TOKEN", "")
    given = (authorization or "").removeprefix("Bearer ").strip()
    if len(token) < 32 or not hmac.compare_digest(given.encode(), token.encode()):
        raise HTTPException(401, "unauthorized")


def _client_local(request: Request):
    # client endpoints are for this machine only; the LAN gateway forwards /worker/* and nothing else
    if request.client is None or request.client.host not in ("127.0.0.1", "::1"):
        raise HTTPException(403, "local clients only")
    if request.headers.get("x-forwarded-for"):
        raise HTTPException(403, "local clients only")


async def _read_bytes(f: UploadFile) -> bytes:
    data = await f.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "image too large")
    return data


async def _read_image(f: UploadFile) -> Image.Image:
    return _decode(await _read_bytes(f))


def _decode(data: bytes) -> Image.Image:
    try:
        im = Image.open(io.BytesIO(data))
        im.load()
        return ImageOps.exif_transpose(im).convert("RGB")
    except Exception:
        raise HTTPException(400, "invalid image")


def _jpeg(im: Image.Image, max_side: int, q: int = 92) -> bytes:
    im = im.copy()
    im.thumbnail((max_side, max_side), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=q)
    return buf.getvalue()


def _mime(data: bytes) -> str:
    return "image/jpeg" if data[:2] == b"\xff\xd8" else "image/webp" if data[8:12] == b"WEBP" else "image/png"


def _png_out(result: dict, fmt: str, extra: dict):
    imgs = result["images"]
    if fmt == "png":
        data = base64.b64decode(imgs[0].get("image_b64") or imgs[0]["png_b64"])
        return Response(data, media_type=_mime(data),
                        headers={"X-Disclaimer": DISCLAIMER, "X-Seconds": str(imgs[0].get("seconds", ""))})
    return JSONResponse({"disclaimer": DISCLAIMER, **extra, "worker": result.get("worker", {}), "images": imgs})


@router.get("/render/health")
def render_health(request: Request):
    _client_local(request)
    age = time.time() - BROKER.worker_seen if BROKER.worker_seen else None
    return {"worker_online": age is not None and age < 45, "worker_last_seen_s": None if age is None else round(age, 1),
            "worker": BROKER.worker_info, "queued": BROKER.queue.qsize(), "cache": cache.stats()}


@router.post("/render/raw")
async def render_raw(request: Request, images: list[UploadFile] | None = File(None), prompt: str = Form(...),
                     width: int = Form(832), height: int = Form(1248), steps: int = Form(4), seeds: str = Form("1"),
                     ref_max_side: int = Form(1024), format: str = Form("json"), lora: str = Form("")):
    """Low-level: reference images + prompt -> images. Used to tune prompts (lab: lora = a LoRA trained on the PC)."""
    _client_local(request)
    from .lab_api import lora_spec
    refs = [_jpeg(await _read_image(f), ref_max_side) for f in images or []]   # none: text to image
    job = Job(secrets.token_hex(8), "raw", prompt, refs, _dim(width), _dim(height), _steps(steps), _seeds(seeds),
              extra={"lora": lora_spec(lora)} if lora else {})
    return _png_out(await BROKER.run(job), format, {"prompt": prompt})


@router.post("/render/tryon")
async def render_tryon(request: Request, person: UploadFile = File(...), garments: list[UploadFile] = File(...),
                       outfit: str = Form(...), seeds: str = Form("1,2"), steps: int = Form(4),
                       framing: str = Form("studio"), garment_side: int = Form(384), person_side: int = Form(768),
                       image_format: str = Form("webp"), max_side: int = Form(0), format: str = Form("json"),
                       rules: str = Form(""), engine: str = Form(""), body: str = Form(""),
                       retry: bool = Form(False)):
    """person photo + garment images + outfit spec (JSON list, same order as garments) -> outfit images.

    rules: {"base_layer": ""|"boxers"|"bra_briefs", "hijab": bool} from the user's profile (modesty.py). Every result
    is checked by the local vision model; one that breaks the rules is never returned (422 {"blocked": why}).

    outfit item: {"name": "cream overshirt", "slot": "base|mid|outer|bottom|shoes|accessory", "wear": "open|closed|tucked|untucked|..."}
    body: the user's saved measurements as JSON ({"heightCm": 165, "weightKg": 60, ...}); the outfit is drawn on that build.
    retry=true with one seed (what the API sends): versions are drawn until one has every piece (accessories you can see
    included), a verified face and no extra leg, up to TRYON_MAX_TRIES; only those are returned (else the best one).
    Reference sizes: garment_side / person_side px. Measured on the RTX 3060 (2026-12-23): 384 / 768 with a 768x1152
    generation keeps the same layering, colours and details as 768 / 1248 at 832x1248, in 17.5 s instead of 44 s on
    the GPU (19 s end to end). The real face is restored from the full-size photo afterwards. Output: image_format png|jpeg|webp,
    max_side px (0 = full 2x size). Each image carries image_b64 + mime (png_b64 too when png).
    """
    _client_local(request)
    from . import modesty
    try:
        items = [outfit_prompt.Item.parse(x) for x in json.loads(outfit)]
        dress = modesty.Rules.parse(rules)
    except (ValueError, TypeError, KeyError) as e:
        raise HTTPException(422, f"invalid outfit or rules: {e}")
    if len(items) != len(garments) or not 1 <= len(items) <= 6:
        raise HTTPException(422, "outfit needs 1-6 items, one per garment image, in the same order")
    if dress.child and any(modesty.refused_for_child(it) for it in items):
        # rule 4: refused before any image is made
        raise HTTPException(422, {"blocked": "child", "message": "This piece can't be tried on a child's profile."})
    image_format = image_format.lower().replace("jpg", "jpeg")
    if image_format not in ("png", "jpeg", "webp"):
        raise HTTPException(422, "image_format must be png, jpeg or webp")
    max_side = 0 if not max_side else max(512, min(int(max_side), 4096))
    side = max(256, min(int(garment_side), 1024))
    pside = max(512, min(int(person_side), 1248))
    p_data = await _read_bytes(person)
    g_data = [await _read_bytes(g) for g in garments]
    m = _body(body)
    rkey = cache.key("tryon", p_data, *g_data, outfit, seeds, steps, framing, side, pside, image_format, max_side, rules, engine,
                     json.dumps(m, sort_keys=True), retry)
    hit = cache.RESULTS.get(rkey)
    if hit is not None:
        res, extra = hit
        return _png_out(res, format, {**extra, "cached": True})
    g_imgs = [_decode(d) for d in g_data]
    cover = modesty.cover_layers(items, g_imgs) if dress.hijab else {}

    async def make(cover: dict):
        # FASHN replaces the whole top area, so it cannot put a layering piece under a garment: FLUX dresses those
        if (engine or tryon_engine()) == "fashn" and not any(cover.values()):
            res, extra = await _fashn_tryon(p_data, g_data, items, image_format, max_side)
            if res is not None:
                return res, extra
            print(f"tryon: FASHN unavailable ({extra.get('why')}), using FLUX", flush=True)
        return await _flux_tryon(p_data, items, g_imgs, framing, side, pside, steps, seeds, image_format, max_side,
                                 dress, cover, m, retry)

    res, extra = await make(cover)
    verdict = await asyncio.to_thread(_dress_check, res, dress, items, cover)
    if verdict.get("why") == "skin bare":
        # a hijab user's outfit showed bare skin its garment names did not reveal: dress again with layering pieces
        cover = modesty.cover_layers(items, g_imgs, force=True)
        res, extra = await make(cover)
        verdict = await asyncio.to_thread(_dress_check, res, dress, items, cover)
    print(f"tryon rules={dress} cover={cover} check={verdict}", flush=True)
    if verdict.get("ok") is not True:
        raise HTTPException(422, {"blocked": verdict.get("why"), "message": "This outfit can't be shown on your photo."})
    extra = {**extra, "rules": {"base_layer": dress.base_layer, "hijab": dress.hijab, "child": dress.child},
             "layering": {k: v for k, v in cover.items() if v}, "dress_check": verdict}
    cache.RESULTS.put(rkey, (res, extra))
    return _png_out(res, format, {**extra, "cached": False})


def _dress_check(res: dict, dress, items, cover: dict) -> dict:
    """The first (best) image against the dress rules. When the checker is offline, only outfits that cannot break
    a rule pass (nothing swim, underwear or see-through; for a hijab user nothing revealing)."""
    from . import modesty
    im = Image.open(io.BytesIO(base64.b64decode(res["images"][0]["image_b64"]))).convert("RGB")
    v = modesty.check_result(im, dress, covered=any(cover.values()))
    if v.get("ok") is None:
        # a child's picture is never returned unchecked
        risky = dress.child or any(modesty.nudity_risk(it) for it in items) or (dress.hijab and any(modesty.revealing(it) for it in items))
        return {"ok": not risky, "why": "result check unavailable" if risky else None, "unchecked": True}
    return v


async def _flux_tryon(p_data, items, g_imgs, framing, side, pside, steps, seeds, image_format, max_side, dress, cover, m=None, retry=False,
                      size: tuple[int, int] | None = None):
    from . import person_prep
    fkey = cache.key("frame", p_data, framing)
    framed_meta = cache.FRAMES.get(fkey)
    if framed_meta is None:
        try:
            framed_meta = await asyncio.to_thread(person_prep.frame, _decode(p_data), framing)
        except ValueError as e:
            raise HTTPException(422, str(e))
        cache.FRAMES.put(fkey, framed_meta)
    framed, meta = framed_meta
    face = person_prep.face_reference(meta, framed)
    from . import physique, prompts
    fit = False
    if dress.who == "man" and prompts.build_word(m or {}) == "full-figured":
        # his BMI says "solid, sturdy": the photo decides whether that is muscle (the local model, once per photo)
        bkey = cache.key("build", p_data, framing)
        build = cache.RESULTS.get(bkey)
        if build is None:
            try:
                build = await asyncio.to_thread(physique.read, framed)
            except Exception:
                build = {}
            if build:                      # an offline or unsure reading is asked again next time
                cache.RESULTS.put(bkey, build)
        fit = physique.muscular(build, m, dress.who)
    prompt = outfit_prompt.build(items, framing, feet_visible=meta["feet_visible"], rules=dress, cover=cover,
                                 face_image=len(items) + 2 if face is not None else None, body=m, muscular=fit)
    refs = [_jpeg(framed, pside, 95)] + [_jpeg(g, side) for g in g_imgs] + ([_jpeg(face, 512, 95)] if face is not None else [])
    job = Job(secrets.token_hex(8), "tryon", prompt, refs, *(size or framed.size), _steps(steps), _seeds(seeds))
    # Diagnostics only: no images, no garment names.
    print(f"tryon {job.id} slots={[i.slot for i in items]} feet_visible={meta['feet_visible']} "
          f"issues={meta['quality'].get('issues')} shoes_line={'take off the shoes' in prompt}", flush=True)
    t0 = time.time()
    res = await BROKER.run(job)
    res["images"] = await asyncio.to_thread(_finish, framed, meta, res["images"], items, g_imgs, image_format, max_side)
    used = list(job.seeds)
    while retry and len(job.seeds) == 1 and len(used) < TRYON_MAX_TRIES and not any(_good(im) for im in res["images"]):
        # quality before speed (2026-12-25: a version without his beanie or bag was shown): a version that misses a
        # piece, the face check or has an extra leg is drawn again, up to TRYON_MAX_TRIES versions (~45 s each)
        nxt = max(used) + 1
        print(f"tryon {job.id}: no version passes every check after {len(used)}, trying seed {nxt}", flush=True)
        jn = Job(secrets.token_hex(8), "tryon", prompt, refs, *(size or framed.size), _steps(steps), [nxt])
        more = await asyncio.to_thread(_finish, framed, meta, (await BROKER.run(jn))["images"], items, g_imgs,
                                       image_format, max_side)
        used.append(nxt)
        res["images"] = _rank(res["images"] + more)
    if retry and len(job.seeds) > 1 and not _legs_ok(res["images"][0]):
        # a third leg is never shown: one more version (each seed draws it in ~5% of pictures, 2026-12-24)
        seed = max(used) + 2
        print(f"tryon {job.id}: an extra leg in every version, trying seed {seed}", flush=True)
        job3 = Job(secrets.token_hex(8), "tryon", prompt, refs, *(size or framed.size), _steps(steps), [seed])
        more = await asyncio.to_thread(_finish, framed, meta, (await BROKER.run(job3))["images"], items, g_imgs,
                                       image_format, max_side)
        res["images"] = _rank(res["images"] + more)
    if retry:
        # only versions that pass every check are shown; when none does, only the best one (never a worse extra)
        res["images"] = [im for im in res["images"] if _good(im)] or res["images"][:1]
        for rank, im in enumerate(res["images"], 1):
            im["rank"] = rank
    print(f"tryon {job.id} total {time.time() - t0:.1f}s", flush=True)
    print(f"tryon {job.id} ranked=" + str([{"seed": im.get("seed"), "face": "natural" if (im.get("identity") or {}).get("natural") else
          "pasted" if (im.get("identity") or {}).get("restored") else "none",
          "check": {k: v for k, v in (im.get("outfit_check") or {}).items() if k != "missing"},
          "missing": len((im.get("outfit_check") or {}).get("missing") or [])} for im in res["images"]]), flush=True)
    return res, {"prompt": prompt, "framing": framing, "photo_quality": meta["quality"]}


def _finish(framed, meta, images, items, g_imgs, image_format="png", max_side=0):
    """Restore the real face, then rank by garment colour fidelity (best first)."""
    from . import outfit_score, person_prep, pose
    slots = outfit_score.scorable_slots(items)
    if not meta.get("feet_visible", True):
        slots = [None if s == "shoes" else s for s in slots]
    for it in images:   # score the generated image (generation size, matches meta["mask"]) before upscaling
        im = Image.open(io.BytesIO(base64.b64decode(it["png_b64"])))
        if im.size != framed.size:      # drawn larger: scored in the layout of meta["mask"]
            im = im.convert("RGB").resize(framed.size, Image.LANCZOS)
        it["check"] = outfit_score.score(im, meta, slots, g_imgs)
    eyewear = any(it.slot == "accessory" and outfit_prompt.EYEWEAR.search(it.name) for it in items)
    images = person_prep.restore_identity_all(framed, meta, images, image_format, max_side, eyewear=eyewear)
    # her real face first: a version whose face could not be restored is never ranked above one that was
    # verified natural face first (the founder's pick), then the pasted real face, then unverified
    from . import outfit_check
    for it in images:   # every listed piece really there, chest covered (local vision model; None when offline)
        im = Image.open(io.BytesIO(base64.b64decode(it["image_b64"]))).convert("RGB")
        it["outfit_check"] = outfit_check.check(im, items)
        it["legs"] = pose.legs_seen(im) if meta.get("feet_visible", True) else None
    return _rank(images)


def _complete(it) -> tuple:
    oc = it.get("outfit_check")
    return (0, 0) if oc is None else (oc["of"] - oc["present"], 1 if oc.get("chest_uncovered") else 0)


def _face_ok(it) -> bool:
    return bool((it.get("identity") or {}).get("restored") or (it.get("identity") or {}).get("natural"))


def _legs_ok(it) -> bool:
    return not (it.get("legs") or 0) >= 3


def _good(it) -> bool:
    """Every listed piece there, chest covered, a verified face and no extra leg."""
    return _complete(it) == (0, 0) and _face_ok(it) and _legs_ok(it)


def _rank(images: list) -> list:
    # the whole outfit first, then a verified generated face, then the photo's face pasted back (glasses lost last)
    images = sorted(images, key=lambda it: (
        not _legs_ok(it), _complete(it), 0 if (it.get("identity") or {}).get("natural") else 1 if (it.get("identity") or {}).get("restored") else 2,
        bool((it.get("identity") or {}).get("glasses_lost")),
        it["check"]["colour_delta_e"] is None, it["check"]["colour_delta_e"] or 0))
    ok = [it for it in images if _face_ok(it)]
    images = ok or images          # a version with an unverified face is shown only when there is no other
    for rank, it in enumerate(images, 1):
        it["rank"] = rank
    return images


def _body(s: str) -> dict:
    """Saved measurements from the API (JSON). Unknown keys and bad values are dropped; {} when absent."""
    from . import prompts
    try:
        d = json.loads(s) if s else {}
    except ValueError:
        return {}
    return {k: float(v) for k, v in (d.items() if isinstance(d, dict) else [])
            if k in prompts.BODY_FIELDS and isinstance(v, (int, float)) and 0 < v < 500}


@router.post("/render/check-photo")
async def check_photo(request: Request, person: UploadFile = File(...)):
    """Fast photo check before try-on (no GPU): problems and plain-language advice for a retake."""
    _client_local(request)
    from . import person_prep
    img = await _read_image(person)
    try:
        _, meta = await asyncio.to_thread(person_prep.frame, img)
    except ValueError as e:
        return {"usable": False, "issues": ["no_person"], "advice": [str(e)]}
    q = meta["quality"]
    blocking = {"no_face"}
    issues, advice = list(q["issues"]), list(q["advice"])
    body_pose = None
    from . import pose
    if pose.available():
        try:
            body_pose = await asyncio.to_thread(pose.detect, img)
            for i, a in zip(body_pose["issues"], body_pose["advice"]):     # pose advice the framing check lacks
                if i in ("side_on", "back_turned", "arms_cover_body", "arms_raised") and i not in issues:
                    issues.append(i); advice.append(a)
        except Exception:
            body_pose = None
    return {"usable": not (blocking & set(issues)), "issues": issues, "advice": advice,
            "face_found": meta["face"] is not None, "feet_visible": meta["feet_visible"],
            "pose": {k: body_pose.get(k) for k in ("facing", "turned", "arms", "full_body")} if body_pose and body_pose.get("found") else None}


@router.post("/render/style-hints")
async def style_hints(request: Request, person: UploadFile = File(...)):
    """Suggested dress rules from the user's own photo (local vision model): hijab, base layer. The user confirms
    them in the profile; nothing is stored here."""
    _client_local(request)
    from . import modesty
    img = await _read_image(person)
    return await asyncio.to_thread(modesty.style_hints, img)


@router.post("/render/stage")
async def stage_photo(request: Request, person: UploadFile = File(...), image_format: str = Form("webp"),
                      max_side: int = Form(0), framing: str = Form("studio")):
    """A person photo cut out and framed on the flat #ECE7DF stage, exactly as try-on results are (no GPU
    generation; the cutout uses the PC GPU when online). Returns the image itself."""
    _client_local(request)
    image_format = image_format.lower().replace("jpg", "jpeg")
    if image_format not in ("png", "jpeg", "webp"):
        raise HTTPException(422, "image_format must be png, jpeg or webp")
    from . import person_prep
    p_data = await _read_bytes(person)
    fkey = cache.key("frame", p_data, framing)
    framed_meta = cache.FRAMES.get(fkey)
    if framed_meta is None:
        try:
            framed_meta = await asyncio.to_thread(person_prep.frame, _decode(p_data), framing)
        except ValueError as e:
            raise HTTPException(422, str(e))
        cache.FRAMES.put(fkey, framed_meta)
    framed, meta = framed_meta
    im = (meta["hires"] if meta.get("hires") is not None else framed).copy()
    if max_side:
        im.thumbnail((max(256, min(int(max_side), 4096)),) * 2, Image.LANCZOS)
    b64, mime = person_prep.encode(im, image_format)
    return Response(base64.b64decode(b64), media_type=mime,
                    headers={"X-Photo-Issues": ",".join(meta["quality"]["issues"])})


@router.post("/pose/detect")
async def pose_detect(request: Request, person: UploadFile = File(...)):
    """MediaPipe pose on this Mac (~15 ms): facing, arms, full body in frame, and retake advice."""
    _client_local(request)
    from . import pose
    if not pose.available():
        raise HTTPException(503, "pose model not installed")
    return await asyncio.to_thread(pose.detect, await _read_image(person))


@router.post("/render/poses")
async def render_poses(request: Request, person: UploadFile = File(...), poses: str = Form(""),
                       external_consent: bool = Form(False), image_format: str = Form("webp"), max_side: int = Form(1536),
                       seed: int = Form(1), body: str = Form(""), studio: bool = Form(False), rules: str = Form(""),
                       others: list[UploadFile] | None = File(None)):
    """Pose suggestions from the user's body photo: the same person and clothes in other poses (AI_BODY_POSES:
    Nano Banana only with external_consent from the user's consent record, else FLUX.2 klein on the PC with the
    real face restored). Each image is checked here (MediaPipe pose + SFace identity); only usable ones return.
    others (studio only, up to 4): the same account's other photos of this person. The ones SFace confirms are the
    same person give the face close-ups and are identity anchors: the studio face must match the person in all of
    them (the mean), not only the one photo."""
    _client_local(request)
    from . import person_prep, pose, providers
    ids = [p.strip() for p in poses.split(",") if p.strip()] or (["studio"] if studio else list(pose.DEFAULT_POSES))
    known = set(pose.POSES) | ({"studio"} if studio else set())
    if not set(ids) <= known or len(ids) > 5 or len(set(ids)) != len(ids):
        raise HTTPException(422, f"poses: up to 5 of {', '.join(sorted(known))}")
    image_format = image_format.lower().replace("jpg", "jpeg")
    if image_format not in ("png", "jpeg", "webp"):
        raise HTTPException(422, "image_format must be png, jpeg or webp")
    max_side = max(512, min(int(max_side or 1536), 4096))
    p_data = await _read_bytes(person)
    o_data = [await _read_bytes(o) for o in (others or [])[:4]] if studio else []
    seed = max(1, min(int(seed), 1_000_000))       # a retry asks for another seed: another image, not the cached one
    m = _body(body)
    from . import modesty, prompts
    try:
        dress = modesty.Rules.parse(rules)
    except (ValueError, TypeError, KeyError) as e:
        raise HTTPException(422, f"invalid rules: {e}")
    # studio=true: the standard base picture (same face, the person's own build, plain fitted basics). The build is
    # read from their own photo by the local vision model (one fixed figure per sex gave everyone the same body)
    build = {}
    from . import physique
    if studio:
        def read_build():
            f0, m0 = person_prep.frame(_decode(p_data), "studio")      # the person, unstretched (a stretch slims)
            return physique.read(m0["hires"] if m0.get("hires") is not None else f0)
        try:
            build = await asyncio.to_thread(read_build)
        except ValueError:
            build = {}                                               # no person found: prep() below says so
    heavy = physique.heavy(build, m, dress.who)
    rkey = cache.key("poses", p_data, ",".join(ids), external_consent, image_format, max_side, seed,
                     json.dumps(m, sort_keys=True), studio, dress.hijab, dress.base_layer, dress.child,
                     json.dumps(build, sort_keys=True), STUDIO_DRAWS if studio else 1, *o_data)
    hit = cache.RESULTS.get(rkey)
    if hit is not None:
        return {**hit, "cached": True}
    # the studio photo first undoes the phone's foreshortening (legs drawn too short under a big head, 2026-12-24)
    stretch = studio and not heavy           # stretching the legs made heavy legs look thin (2026-12-24)
    fkey = cache.key("frame", p_data, "studio", "legs-fixed" if stretch else "", dress.child)
    framed_meta = cache.FRAMES.get(fkey)
    if framed_meta is None:
        def prep():
            from . import proportion
            photo, fix = proportion.correct(_decode(p_data), child=dress.child) if stretch else (_decode(p_data), {})
            f, mt = person_prep.frame(photo, "studio")
            return f, {**mt, "legs_fix": fix}
        try:
            framed_meta = await asyncio.to_thread(prep)
        except ValueError as e:
            raise HTTPException(422, str(e))
        cache.FRAMES.put(fkey, framed_meta)
    framed, meta = framed_meta
    original = meta["hires"] if meta.get("hires") is not None else framed

    # Poses the photo already shows are not suggested again; the next unused pose takes the place.
    orig_pose = await asyncio.to_thread(pose.detect, original)
    if orig_pose.get("found") and not poses.strip() and not studio:
        keep = [p for p in ids if not pose.POSES[p]["check"](orig_pose)]
        spare = [p for p in pose.POSES if p not in ids and not pose.POSES[p]["check"](orig_pose)]
        ids = (keep + spare)[:len(ids)]

    face_ref = person_prep.face_reference(meta, framed) if studio else None
    anchors: list = []                       # the person's other photos, confirmed the same person
    if o_data:
        def verify():
            ok = []
            for d in o_data:
                try:
                    im = _decode(d)
                except Exception:
                    continue
                if pose.same_person(original, im).get("same") is True:   # another person's photo is never used
                    ok.append(im)
            return ok
        anchors = await asyncio.to_thread(verify)
    # the photo's own face close-up first, then the clearest front-on face from their other photos: his gym selfie
    # with his night photo's face as image 3 matched all of his photos at 0.45 against 0.35 alone (2026-12-25)
    own = [face_ref] if face_ref is not None else []
    face_refs = own + ((await asyncio.to_thread(person_prep.best_faces, anchors, 2 - len(own))) if anchors else [])
    head: dict = {}
    if studio:
        def read_head():
            crops = [face_ref] + [person_prep.face_crop(a, f) for a in anchors[:2] if (f := person_prep.detect_face(a))]
            try:
                return physique.head_words(crops, dress.who, head_covering=dress.hijab)
            except Exception:
                return {}
        head = await asyncio.to_thread(read_head)

    who = dress.who
    sex = who if who in ("man", "woman") else ""          # women and men get their own pose wording; children neutral
    # the studio photo is drawn at 1024x1536 (a 2x enlargement of 768x1152 left every face soft, 2026-12-24)
    gw, gh = (STUDIO_W, STUDIO_H) if studio else (framed.width, framed.height)
    drawn: dict[str, list[bytes]] = {}       # a studio photo's other drawings on the PC, compared after the first

    async def generate(pid: str, local_only: bool = False):
        words = pose.studio_words(who) if pid == "studio" else pose.pose_words(pid, sex)
        prompt = (prompts.studio_model(words, m, head_covering=dress.hijab, face_image=2 if face_refs else None,
                                       who=who, build=build, face_count=len(face_refs), head=head) if studio
                  else pose.pose_prompt(pid, m, sex))
        t = time.time()

        def flux() -> bytes | None:
            from . import gpu
            if not gpu.available("generate"):
                return None
            ref1 = original.resize((gw, gh), Image.LANCZOS) if studio else framed
            refs = [_jpeg(ref1, max(gw, gh), 95)] + ([_jpeg(f, 512, 95) for f in face_refs] if studio
                                                     else [_jpeg(face_ref, 512, 95)] if face_ref is not None else [])
            # the studio photo is drawn once (~35 s on the PC): three drawings took ~2 min, too long to wait (the
            # founder, 2026-12-25); a face that does not match asks for a better photo instead. STUDIO_DRAWS > 1 keeps
            # the closest of several (one seed gave his face 0.82, the next 0.43)
            seeds = [seed + i for i in range(STUDIO_DRAWS)] if studio else [seed]
            job = Job(secrets.token_hex(8), "pose", prompt, refs, gw, gh, 4, seeds, timeout=240 + 60 * len(seeds))
            try:
                imgs = [base64.b64decode(i["png_b64"]) for i in BROKER.run_sync(job)["images"]]
                drawn[pid] = imgs[1:]
                return imgs[0]
            except Exception as e:
                print(f"poses: FLUX job for {pid} failed: {e!r}", flush=True)
                raise

        try:
            if local_only:
                out, pm = await asyncio.to_thread(flux), {"provider": "local", "model": "local"}
            else:
                # the prompt names image 2 (the face close-up): the paid model gets it too, not only FLUX (2026-12-24)
                ext = [original] + (face_refs if studio else [])
                out, pm = await asyncio.to_thread(providers.image_task, "body_poses", prompt, ext, local=flux,
                                                  personal=True, consent=external_consent and not dress.child)
        except Exception as e:
            out, pm = None, {"tried": [type(e).__name__]}
        return pid, out, pm, time.time() - t

    def finish(pid: str, out: bytes | None, pm: dict, gen_s: float) -> dict:
        label = (pose.STUDIO if pid == "studio" else pose.POSES[pid])["label"]
        if not out:
            return {"id": pid, "label": label, "usable": False, "why": "no image model available",
                    "tried": pm.get("tried")}
        t = time.time()
        gen = Image.open(io.BytesIO(out)).convert("RGB")
        if pm.get("provider") == "local" and studio:
            if STUDIO_DEBUG_DIR:          # lab only (unset in the app): every drawing as FLUX made it, with its face score
                k = f"{int(time.time() * 1000)}"
                gen.save(f"{STUDIO_DEBUG_DIR}/{k}-raw.jpg", quality=92)
                print(f"studio debug {k}: face={pose.same_person(original, gen).get('score')}", flush=True)
            # the studio photo: FLUX draws the face from the close-up; its own face is kept when verified (a pasted face
            # from a small or blurry photo looked smeared with a seam at the mouth, 2026-12-24)
            gen, ident = person_prep.natural_or_restored(framed, meta, gen, beard_possible=dress.base_layer == "boxers" and not dress.child)
        elif pm.get("provider") == "local":         # FLUX keeps the framing: paste the real face back when it aligns
            gen, ident = person_prep.restore_identity(framed, meta, gen)
        else:
            ident = {"restored": False, "reason": "external model"}
        gen = person_prep.restage(gen)
        chk = pose.check_suggestion(original, gen, pid, beard_possible=dress.base_layer == "boxers" and not dress.child)
        score = (chk.get("identity") or {}).get("score")
        need = STUDIO_MIN_NATURAL if ident.get("natural") else STUDIO_MIN_IDENTITY
        across, main = None, score
        if studio and anchors and isinstance(score, (int, float)):
            # the face must be the person in all of their photos, not a copy of one photo's face
            each = [score] + [pose.same_person(a, gen).get("score") for a in anchors]
            each = [s for s in each if isinstance(s, (int, float))]
            across = {"each": each, "mean": round(sum(each) / len(each), 3)}
            score, need = across["mean"], STUDIO_MIN_ACROSS
        margin = round(score - need, 3) if isinstance(score, (int, float)) else None   # drawn and pasted faces compared fairly
        pasted_loose = bool(across) and not ident.get("natural") and not main >= STUDIO_MIN_IDENTITY   # a smeared paste
        if studio and chk["usable"] and (not (isinstance(score, (int, float)) and score >= need) or pasted_loose):
            # every try-on starts from the studio photo: a face that only loosely matches is not good enough
            why = (f"pasted face match {main} below {STUDIO_MIN_IDENTITY} for a studio photo" if pasted_loose and score >= need
                   else f"face match {score} below {need} for a studio photo" + (" (mean over their photos)" if across else ""))
            chk = {**chk, "usable": False, "why": why, "tip": FACE_TIP}
        if studio and not chk["usable"] and (chk.get("identity") or {}).get("same") is False and not chk.get("tip"):
            # a face so far off it reads as someone else (0.22 on his fitting-room selfie, 2026-12-25): the same advice
            chk = {**chk, "why": chk.get("why") or f"face match {score}: not the same person", "tip": FACE_TIP}
        if studio and chk["usable"] and build.get("over") is False:
            # a body drawn heavier than the photo is never the base picture (the founder drawn chunky, 2026-12-25)
            try:
                drawn_build = physique.read(gen)
            except Exception:
                drawn_build = {}
            if physique.heavier(build, drawn_build):
                chk = {**chk, "usable": False, "why": "body drawn heavier than in the photo"}
        if max(gen.size) > max_side:
            gen.thumbnail((max_side, max_side), Image.LANCZOS)
        rec = {"id": pid, "label": label, "usable": chk["usable"], "check": chk,
               "face_restored": ident.get("restored", False), "provider": pm.get("provider"), "model": pm.get("model"),
               "seconds": round(gen_s + time.time() - t, 1), "width": gen.width, "height": gen.height}
        if studio:
            rec["face_margin"] = margin
            if across:
                rec["face_across"] = across
        if chk.get("why"):
            rec["why"] = chk["why"]
        if chk.get("tip"):
            rec["tip"] = chk["tip"]
        if chk["usable"]:
            rec["image_b64"], rec["mime"] = person_prep.encode(gen, image_format)
        return rec

    t0 = time.time()
    made = await asyncio.gather(*[generate(p) for p in ids])     # all renders first: the clean-up jobs
    if not any(m[1] for m in made):     # nothing rendered at all (PC worker offline): an outage, not "pose not possible"
        print(f"poses {len(ids)}: no image model available, tried={[m[2].get('tried') for m in made]}", flush=True)
        raise HTTPException(503, "The picture studio is offline right now. Try again in a few minutes.")
    results = [await asyncio.to_thread(finish, *m) for m in made]  # then never wait behind them on the PC
    # a paid picture that fails a check (the face drifted: 0.54 and 0.60 on two of three studio photos, 2026-12-24)
    # is drawn once more on the PC, where the face comes from the close-up: the user gets a picture, not nothing
    again = [r["id"] for r in results if not r["usable"] and r.get("provider") not in (None, "local")]
    if again:
        redo = {m[0]: m for m in await asyncio.gather(*[generate(p, local_only=True) for p in again]) if m[1]}
        fixed = {pid: await asyncio.to_thread(finish, *m) for pid, m in redo.items()}
        for r in fixed.values():
            r["paid_rejected"] = next(x.get("why") for x in results if x["id"] == r["id"])
        results = [fixed.get(r["id"], r) for r in results]
    for i, r in enumerate(results):          # the studio photo: the usable drawing with the closest face
        more = drawn.pop(r["id"], []) if r.get("provider") == "local" else []
        if not more:
            continue
        pm = {"provider": r.get("provider"), "model": r.get("model")}
        tries = [r] + [await asyncio.to_thread(finish, r["id"], out, pm, 0.0) for out in more]
        best = max(tries, key=lambda x: (x["usable"], x.get("face_margin") if x.get("face_margin") is not None else -9))
        results[i] = {**best, "draws": len(tries), "faces": [x.get("face_margin") for x in tries],
                      "seconds": round(sum(x.get("seconds") or 0 for x in tries), 1),
                      **({"paid_rejected": r["paid_rejected"]} if r.get("paid_rejected") else {})}
    print(f"poses {len(ids)} in {time.time() - t0:.1f}s: " + ", ".join(
        f"{r['id']}={'ok' if r['usable'] else 'rejected'}({r.get('provider')},{r.get('seconds')}s,"
        f"id={((r.get('check') or {}).get('identity') or {}).get('score')},pose={((r.get('check') or {}).get('pose') or {})})"
        for r in results), flush=True)
    body = {"disclaimer": "AI-generated poses of your photo. Not a fit or size preview.",
            "poses": [r for r in results if r["usable"]],
            "rejected": [{**{k: r.get(k) for k in ("id", "label", "why", "check", "provider", "tried")},
                          **({"tip": r["tip"]} if r.get("tip") else {})} for r in results if not r["usable"]],
            "photo_pose": {k: orig_pose.get(k) for k in ("facing", "arms")} if orig_pose.get("found") else None,
            "seconds": round(time.time() - t0, 1)}
    if studio:   # what the studio photo was drawn from (no measurements in it): the build read and the leg stretch
        body["studio"] = {"build": build, "who": dress.who, "legs_stretched": (meta.get("legs_fix") or {}).get("stretched", 1.0),
                          "other_photos": {"sent": len(o_data), "same_person": len(anchors)}, "face_refs": len(face_refs),
                          "head": head}
    if body["poses"]:
        cache.RESULTS.put(rkey, body)
    return {**body, "cached": False}


UNDER = ("The person in this photo wears a {x}. What single clothing item is worn directly under the {x}, visible "
         "between its edges? Reply with JSON only: {{\"under\": \"colour and garment name in at most 4 words, or none\"}}")


def _worn_under(img, x: str) -> str:
    """For a removal: the garment under it, named by the local vision model ('' when unknown or offline)."""
    if not x:
        return ""
    from . import gpu, modesty
    try:
        d = modesty._json(gpu.describe(img, UNDER.format(x=x), 40)) or {}
    except Exception:
        return ""
    u = str(d.get("under") or "").strip().lower()
    u = re.sub(r"[^a-z \-]", "", u)[:40].strip()
    return "" if not u or u in ("none", "nothing", "unknown", "skin") or x.lower() in u else u


# a face FLUX drew from the close-up scores lower than a pasted copy of the photo even when it is clearly her
# (0.46-0.55 on her own sharp studio faces, 2026-12-24); a pasted face must match closely or it looks smeared
STUDIO_MIN_NATURAL = float(os.environ.get("STUDIO_MIN_NATURAL", "0.45"))
STUDIO_W, STUDIO_H = 1024, 1536
# the mean face match over all of the person's photos; his real photos match each other at 0.54-0.66 (2026-12-25)
STUDIO_MIN_ACROSS = float(os.environ.get("STUDIO_MIN_ACROSS", "0.42"))
STUDIO_DEBUG_DIR = os.environ.get("STUDIO_DEBUG_DIR", "")                 # lab only: saves every studio drawing
STUDIO_DRAWS = max(1, min(int(os.environ.get("STUDIO_DRAWS", "1")), 5))   # studio drawings per request; the best face is kept
# what the user is told when the studio face does not match them: the photo is the fix, not another wait
FACE_TIP = ("We couldn't get your face right from this photo: its features aren't clear enough. "
            "Take a new photo facing the camera, in good light, with nothing in front of your face.")
STUDIO_MIN_IDENTITY = float(os.environ.get("STUDIO_MIN_IDENTITY", "0.75"))   # SFace; 0.64 on a dark night photo looked like someone else (2026-12-24)

EDIT_REFUSED = {
    "strip": "Underwear always stays on in I Styles pictures, so this change can't be made.",
    "child": "This change can't be made on a child's profile.",
    "nudity": "This change can't be shown.",
    "hair uncovered": "This change would show your hair, so it wasn't saved.",
    "skin bare": "This change would show more skin than your dress settings allow, so it wasn't saved.",
    "identity": "The change altered your face, so it wasn't saved. Try a smaller change or a new photo.",
    "facial_hair": "The change altered your face, so it wasn't saved. Try a smaller change or a new photo.",
    "no garment": "The changed picture lost the garment, so it wasn't saved. Try describing the change differently.",
    "no model": "No image model is available right now. Try again later.",
}


def _refuse(why: str):
    raise HTTPException(422, {"blocked": why, "message": EDIT_REFUSED.get(why, "This change can't be made.")})


@router.post("/render/edit")
async def render_edit(request: Request, image: UploadFile = File(...), reference: UploadFile | None = File(None),
                      kind: str = Form(...), instruction: str = Form(...), rules: str = Form(""),
                      external_consent: bool = Form(False), image_format: str = Form("webp"),
                      max_side: int = Form(1536), body: str = Form("")):
    """A change the user asked for on one generated picture, in their own words: ONE image request (never retried
    here). kind=product: a closet piece's product photo (reference = the real garment photo); kind=person: the user's
    studio photo, checked like every person picture (same face, same facial hair, dress rules). Refused -> 422
    {blocked, message}, nothing returned."""
    _client_local(request)
    from . import garment_ai, gpu, modesty, person_prep, pose, prompts, providers
    if kind not in ("product", "person"):
        raise HTTPException(422, "kind must be product or person")
    instr = prompts.clean_instruction(instruction)
    if not instr:
        raise HTTPException(422, "instruction: 3-200 characters")
    image_format = image_format.lower().replace("jpg", "jpeg")
    if image_format not in ("png", "jpeg", "webp"):
        raise HTTPException(422, "image_format must be png, jpeg or webp")
    max_side = max(512, min(int(max_side or 1536), 4096))
    try:
        dress = modesty.Rules.parse(rules)
    except (ValueError, TypeError, AttributeError):
        raise HTTPException(422, "rules: {base_layer, hijab}")
    if kind == "person" and modesty.asks_to_strip(instr, dress.child):
        _refuse("child" if dress.child else "strip")
    cur_data = await _read_bytes(image)
    cur = Image.open(io.BytesIO(cur_data))
    cur = ImageOps.exif_transpose(cur)
    if cur.mode in ("RGBA", "LA", "P"):                     # product photos are transparent: flatten on white
        cur = cur.convert("RGBA"); bg = Image.new("RGB", cur.size, (255, 255, 255)); bg.paste(cur, mask=cur.split()[3]); cur = bg
    cur = cur.convert("RGB")
    ref = _decode(await _read_bytes(reference)) if reference is not None else None

    def work():
        if kind == "product":
            prompt = prompts.product_edit(instr)
            refs = [cur] + ([ref] if ref is not None else [])

            def flux() -> bytes | None:
                if not gpu.available("generate"):
                    return None
                job = Job(secrets.token_hex(8), "product", prompt, [_jpeg(r, 768) for r in refs], 768, 960, 4, [1])
                return base64.b64decode(BROKER.run_sync(job, 180)["images"][0]["png_b64"])
            out, meta = providers.image_task("product_photo", prompt, refs, local=flux)
            if not out:
                return None, meta, "no model", {}
            shot = Image.open(io.BytesIO(out)).convert("RGB")
            cut = garment_ai.transparent(shot, garment_ai.item_mask(shot)[0])
            if cut is None:
                return None, meta, "no garment", {}
            buf = io.BytesIO(); cut.save(buf, "WEBP", quality=90, alpha_quality=100, method=4)
            return buf.getvalue(), meta, None, {}

        prompt = prompts.person_edit(instr, head_covering=dress.hijab, m=_body(body), under=_worn_under(cur, prompts.removed(instr)))
        framed, fmeta = person_prep.frame(cur, "studio")

        def flux() -> bytes | None:
            if not gpu.available("generate"):
                return None
            job = Job(secrets.token_hex(8), "pose", prompt, [_jpeg(framed, 768, 95)], framed.width, framed.height, 4, [1])
            return base64.b64decode(BROKER.run_sync(job, 300)["images"][0]["png_b64"])
        # a child's photo never leaves the home machines
        out, meta = providers.image_task("body_poses", prompt, [cur], local=flux, personal=True,
                                         consent=external_consent and not dress.child)
        if not out:
            return None, meta, "no model", {}
        gen = Image.open(io.BytesIO(out)).convert("RGB")
        if meta.get("provider") == "local":
            gen, _ = person_prep.restore_identity(framed, fmeta, gen)
        ident = pose.same_person(cur, gen)
        hair = pose.facial_hair_kept(cur, gen, dress.base_layer == "boxers" and not dress.child)
        chk = {"identity": ident, "facial_hair": hair}
        if ident.get("same") is not True:
            return None, meta, "identity", chk
        if hair.get("ok") is not True:
            return None, meta, "facial_hair", chk
        dc = modesty.check_result(gen, dress)
        chk["dress_check"] = dc
        if dc["ok"] is False:
            return None, meta, ("nudity" if dc["why"] in ("nudity", "a child shown undressed") else
                                "hair uncovered" if dc["why"] == "hair uncovered" else "skin bare"), chk
        if dc["ok"] is None and (dress.hijab or dress.child):   # checker offline: not risked
            return None, meta, "no model", chk
        if max(gen.size) > max_side:
            gen.thumbnail((max_side, max_side), Image.LANCZOS)
        b64, _mime_t = person_prep.encode(gen, image_format)
        return base64.b64decode(b64), meta, None, chk

    t0 = time.time()
    data, meta, why, chk = await asyncio.to_thread(work)
    print(f"edit {kind} in {time.time() - t0:.1f}s: {'ok' if data else why} ({meta.get('provider')}, {meta.get('model')})", flush=True)
    if not data:
        _refuse(why)
    return {"image_b64": base64.b64encode(data).decode(), "mime": _mime(data), "provider": meta.get("provider"),
            "model": meta.get("model"), "check": chk, "instruction": instr, "seconds": round(time.time() - t0, 1),
            "label": "AI-edited picture"}


@router.post("/render/product")
async def render_product(request: Request, image: UploadFile = File(...), what: str = Form(...),
                         seeds: str = Form("1,2"), format: str = Form("json")):
    """garment photo -> clean e-commerce product shot."""
    _client_local(request)
    what = outfit_prompt.clean_name(what)
    g = await _read_image(image)
    job = Job(secrets.token_hex(8), "product", outfit_prompt.product(what), [_jpeg(g, 768)], 768, 960, 4, _seeds(seeds))
    return _png_out(await BROKER.run(job), format, {"what": what})


_FASHN_CATS = {"tops", "bottoms", "one-pieces"}
# App slot -> FASHN category, in the order FASHN dresses the person (inner layers first, the coat last).
FASHN_SLOT = {"full": "one-pieces", "base": "tops", "mid": "tops", "bottom": "bottoms", "outer": "tops"}
FASHN_ORDER = ("full", "base", "mid", "bottom", "outer")


def tryon_engine() -> str:
    """AI_TRYON=fashn (FASHN VTON 1.5 on the PC; FLUX when FASHN cannot run) or flux."""
    from . import gpu
    if os.environ.get("AI_TRYON", "flux") == "fashn" and gpu.available("fashn-eval"):
        return "fashn"
    return "flux"


def fashn_settings() -> dict:
    """The quality-preserving FASHN settings measured on the RTX 3060 (2026-12-23): 20 steps, guidance on the first
    6 (27 s per garment, the same garment as FASHN's own sampler). Step caching and torch.compile are opt-in
    (FASHN_CACHE=2, FASHN_COMPILE=1): faster (15-20 s) but they change the computation slightly, and compile adds
    ~4 minutes to the first run after the PC restarts."""
    accel = {"cache": max(0, min(int(os.environ.get("FASHN_CACHE", "0")), 4)),
             "compile": os.environ.get("FASHN_COMPILE", "0") == "1"}
    return {"steps": int(os.environ.get("FASHN_STEPS", "20")), "cfg_steps": int(os.environ.get("FASHN_CFG_STEPS", "6")),
            "seed": 42, "accel": {k: v for k, v in accel.items() if v}}


async def _fashn_tryon(p_data: bytes, g_data: list[bytes], items: list, image_format: str, max_side: int):
    """Whole outfit with FASHN, garments applied one after another. Shoes and accessories are not supported by
    FASHN: they are skipped and reported. Returns (result, extra) or (None, {"why": ...})."""
    from . import person_prep
    order = sorted((k for k, it in enumerate(items) if it.slot in FASHN_SLOT), key=lambda k: FASHN_ORDER.index(items[k].slot))
    skipped = [items[k].slot for k in range(len(items)) if items[k].slot not in FASHN_SLOT]
    if not order:
        return None, {"why": "no tops, bottoms or one-pieces"}
    cfg = fashn_settings()
    imgs = [_jpeg(_decode(p_data), 1536, 95)] + [_jpeg(_decode(g_data[k]), 1024, 95) for k in order]
    cats = [{"category": FASHN_SLOT[items[k].slot], "photo_type": "flat-lay"} for k in order]
    job = Job(secrets.token_hex(8), "fashn", "", imgs, steps=cfg["steps"], timeout=180 + 90 * len(cats),
              extra={"garments": cats,
                     "steps": cfg["steps"], "seed": cfg["seed"], "cfg_steps": min(cfg["cfg_steps"], cfg["steps"]),
                     "accel": cfg["accel"]})
    t = time.time()
    try:
        res = await BROKER.run(job)
    except HTTPException as e:
        return None, {"why": e.detail}
    out = Image.open(io.BytesIO(base64.b64decode(res["images"][0]["png_b64"]))).convert("RGB")
    if max_side and max(out.size) > max_side:
        out.thumbnail((max_side, max_side), Image.LANCZOS)
    b64, mime = person_prep.encode(out, image_format)
    stats = res.get("fashn") or {}
    print(f"tryon {job.id} engine=fashn garments={len(cats)} skipped={skipped} {time.time() - t:.1f}s "
          f"{json.dumps({k: stats.get(k) for k in ('total_s', 'load_s', 'passes')})}", flush=True)
    img = {"image_b64": b64, "mime": mime, "width": out.width, "height": out.height, "rank": 1,
           "seconds": stats.get("total_s"), "check": None}
    if image_format == "png":
        img["png_b64"] = b64
    return ({"images": [img], "worker": {"engine": "fashn-vton-1.5", **{k: stats.get(k) for k in ("total_s", "load_s")}}},
            {"engine": "fashn-vton-1.5", "skipped_slots": skipped, "settings": cfg,
             "note": "FASHN VTON 1.5 does not render shoes or accessories" if skipped else ""})


@router.post("/eval/fashn")
async def eval_fashn(request: Request, person: UploadFile = File(...), garments: list[UploadFile] = File(...),
                     categories: str = Form(...), photo_type: str = Form("flat-lay"), steps: int = Form(30),
                     seed: int = Form(42), cfg_steps: int = Form(6), cache: int = Form(2), sage: bool = Form(False),
                     compile: bool = Form(True)):
    """EVALUATION ONLY (this machine): FASHN VTON 1.5 on the PC, garments applied one after another.
    Not used by the app: its human parser is licensed for research/evaluation only. Returns the raw output.
    Speed defaults measured on the RTX 3060 (2026-12-23), same images on 3 outfits: 20 steps, guidance on the first 6,
    step caching every 2nd late step, torch.compile -> 15 s per garment (was 42 s). SageAttention (sage=true, 11 s) is
    off: alone it once turned a closed polo into an open shirt, and garments must not change. cfg_steps=-1,
    cache=0, sage=false, compile=false give FASHN's original sampler. The first compiled run takes ~4 minutes."""
    _client_local(request)
    cats = [c.strip() for c in categories.split(",")]
    if len(cats) != len(garments) or not set(cats) <= _FASHN_CATS or photo_type not in ("flat-lay", "model"):
        raise HTTPException(400, "one category per garment: tops, bottoms or one-pieces; photo_type flat-lay|model")
    if not 10 <= steps <= 50:
        raise HTTPException(400, "steps 10-50")
    imgs = [_jpeg(_decode(await _read_bytes(person)), 1536, 95)] + [_jpeg(_decode(await _read_bytes(g)), 1024, 95) for g in garments]
    job = Job(secrets.token_hex(8), "fashn", "", imgs, steps=steps,
              extra={"garments": [{"category": c, "photo_type": photo_type} for c in cats], "steps": steps, "seed": seed,
                     "cfg_steps": None if cfg_steps < 0 else min(cfg_steps, steps),
                     "accel": {k: v for k, v in {"cache": max(0, min(cache, 4)), "sage": sage, "compile": compile}.items() if v}})
    res = await BROKER.run(job)
    im = res["images"][0]
    return {"image_b64": im.get("png_b64"), "mime": "image/jpeg", "stats": res.get("fashn"),
            "label": "FASHN VTON 1.5 evaluation output (not used by the app)"}


@router.get("/worker/next")
async def worker_next(wait: float = 25, authorization: str | None = Header(None), x_worker_info: str | None = Header(None)):
    _worker_auth(authorization)
    if x_worker_info:
        try:
            info = json.loads(x_worker_info)
            if isinstance(info, dict) and len(x_worker_info) < 2000:
                BROKER.worker_info = info
        except ValueError:
            pass
    code = BROKER.worker_info.get("code")
    if code and code != worker_code_hash():
        return {"restart": True}            # the worker reloads its code from the Mac and comes back
    job = await BROKER.next(max(1.0, min(wait, 30)))
    if job is None:
        return Response(status_code=204)
    return {"id": job.id, "kind": job.kind, "prompt": job.prompt, "width": job.width, "height": job.height,
            "steps": job.steps, "seeds": job.seeds, "extra": job.extra,
            "images": [base64.b64encode(b).decode() for b in job.images]}


_CODE: dict = {}


def worker_code_hash() -> str:
    import hashlib
    path = os.path.join(os.path.dirname(__file__), "..", "pc_worker", "worker.py")
    try:
        m = os.path.getmtime(path)
    except OSError:
        return ""
    if _CODE.get("mtime") != m:
        _CODE.update(mtime=m, sha=hashlib.sha256(open(path, "rb").read()).hexdigest()[:16])
    return _CODE["sha"]


@router.post("/worker/result/{job_id}")
async def worker_result(job_id: str, request: Request, authorization: str | None = Header(None)):
    _worker_auth(authorization)
    body = await request.body()
    if len(body) > 80 * 1024 * 1024:
        raise HTTPException(413, "too large")
    job = BROKER.jobs.get(job_id)
    if job is None:
        return {"ok": False, "reason": "unknown or expired job"}
    job.result = json.loads(body)
    job.done.set()
    return {"ok": True}


def _dim(v: int) -> int:
    v = max(256, min(int(v), 1536))
    return v - v % 16


def _steps(v: int) -> int:
    return max(1, min(int(v), 12))


def _seeds(s: str) -> list[int]:
    try:
        out = [int(x) for x in str(s).split(",") if x.strip()]
    except ValueError:
        raise HTTPException(422, "seeds must be comma-separated integers")
    if not 1 <= len(out) <= 4:
        raise HTTPException(422, "1-4 seeds")
    return out
