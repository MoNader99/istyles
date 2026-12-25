"""Interchangeable AI providers, chosen by configuration only (services/ai/.env), so models can change without
touching the app. Each task lists providers in order; the first one that is configured and healthy answers:

    AI_CLASSIFY=claude:claude-haiku-5-5,gemini:gemini-3.5-flash-lite,local     garment recognition (image -> JSON)
    AI_RECOMMEND=claude:claude-haiku-5-5,gemini:gemini-3.5-flash-lite,local    outfit picks + stylist lines (text -> JSON)
    AI_VERIFY=claude:claude-haiku-5-5,gemini:gemini-3.5-flash-lite,local       product-photo checks (image -> JSON)
    AI_PRODUCT_PHOTO=nanobanana:gemini-nano-banana-2.1,local                   premium product photo (image -> image)
    AI_BODY_POSES=nanobanana:gemini-nano-banana-2.1,local                      pose variations of the user's photo

A provider without a key, out of credit, refusing or failing is skipped and rested for a while; "local" (models on
this Mac and the home PC) always remains, so the app keeps working.

Privacy. personal=True marks body photos and try-on results. They go only to "local", unless
the user consented in the app (BODY_PHOTO_EXTERNAL_AI, passed per request; AI_PERSONAL_EXTERNAL=0 turns it off), and never to Google's free tier (its terms let
Google use free-tier inputs to improve products, with human review). Nano Banana is also off until
NANO_BANANA_ENABLED=1 (it has no free tier: billing must be approved first).
"""
from __future__ import annotations
import base64
import hashlib
import io
import json
import os
import threading
import time
from concurrent.futures import Future
from dataclasses import dataclass, field
from typing import Callable

from PIL import Image


def _load_env_file(path: str = os.path.join(os.path.dirname(__file__), "..", ".env")) -> None:
    """services/ai/.env (git-ignored, mode 600) holds provider keys; real environment variables win."""
    try:
        lines = open(path, encoding="utf-8").read().splitlines()
    except OSError:
        return
    for line in lines:
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


if not os.environ.get("ISTYLES_NO_ENV_FILE"):
    _load_env_file()

from . import cache

DEFAULTS = {
    "classify": "claude:claude-haiku-5-5,gemini:gemini-3.5-flash-lite,local",
    "recommend": "claude:claude-haiku-5-5,gemini:gemini-3.5-flash-lite,local",
    "verify": "claude:claude-haiku-5-5,gemini:gemini-3.5-flash-lite,local",
    "product_photo": "nanobanana:gemini-nano-banana-2.1,local",
    "body_poses": "nanobanana:gemini-nano-banana-2.1,local",
    # front view of a garment on an invisible mannequin (for the mannequin's shells): Nano Banana only. FLUX klein
    # invented garments here in the lab (a tutu became a dress, trousers a jumpsuit).
    "garment_front": "nanobanana:gemini-nano-banana-2.1",
}
# list prices per million tokens (input, output), for the usage report; verified 2026-12-23 where noted
PRICES = {"claude-haiku-5-5": (0.10, 0.50), "gemini-3.5-flash-lite": (0.30, 2.50)}
IMAGE_PRICE = {"gemini-nano-banana-2.1": 0.0336}     # per 1K image (third-party listings; Google page not reachable)
REST_S = {"credit": 21600, "auth": 3600, "error": 60, "budget": 3600}


class Budget:
    """Application-level spending cap across every paid provider (AI_SPEND_LIMIT_USD, default $18 of the $20 credit,
    leaving a $2 buffer). The running total is kept in .local/ai-spend.json, so restarts do not reset it. A call is
    refused before it is made when the total plus its worst-case cost would pass the cap; then the chain falls
    through to the local models. Costs are estimated from token counts at list prices (thinking tokens included)."""
    RESERVE = {"text": 0.01, "image": 0.08}

    def __init__(self):
        self.lock = threading.Lock()

    @property
    def path(self) -> str:
        return os.environ.get("AI_SPEND_FILE") or os.path.join(os.path.dirname(__file__), "..", "..", "..", ".local", "ai-spend.json")

    @property
    def limit(self) -> float:
        try:
            return float(os.environ.get("AI_SPEND_LIMIT_USD", "18"))
        except ValueError:
            return 0.0

    def _read(self) -> dict:
        try:
            return json.load(open(self.path))
        except (OSError, ValueError):
            return {"spent_usd": 0.0, "calls": 0, "by_model": {}}

    def spent(self) -> float:
        with self.lock:
            return float(self._read().get("spent_usd", 0.0))

    def allows(self, kind: str) -> bool:
        return self.spent() + self.RESERVE[kind] <= self.limit

    def charge(self, model: str, usd: float) -> None:
        with self.lock:
            d = self._read()
            d["spent_usd"] = round(float(d.get("spent_usd", 0.0)) + usd, 6)
            d["calls"] = int(d.get("calls", 0)) + 1
            d.setdefault("by_model", {})[model] = round(float(d["by_model"].get(model, 0.0)) + usd, 6)
            d["updated"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            os.makedirs(os.path.dirname(os.path.abspath(self.path)), exist_ok=True)
            tmp = self.path + ".tmp"
            with open(tmp, "w") as f:
                json.dump(d, f)
            os.replace(tmp, self.path)


BUDGET = Budget()
RESULTS = cache.LRU("ai-answers", 16)                 # task results, keyed by provider list + inputs


def chain(task: str) -> list[tuple[str, str]]:
    raw = os.environ.get(f"AI_{task.upper()}", DEFAULTS[task])
    out = []
    for part in raw.split(","):
        kind, _, model = part.strip().partition(":")
        if kind:
            out.append((kind, model))
    return out


@dataclass
class Health:
    calls: int = 0
    failures: int = 0
    tokens_in: int = 0
    tokens_out: int = 0
    images: int = 0
    last_ms: int = 0
    resting_until: float = 0.0
    reason: str = ""
    cost_usd: float = 0.0
    last_usd: float = 0.0


HEALTH: dict[str, Health] = {}
_LOCK = threading.Lock()
_INFLIGHT: dict[str, Future] = {}


def _h(name: str) -> Health:
    return HEALTH.setdefault(name, Health())


def configured(kind: str) -> tuple[bool, str]:
    if kind == "local":
        return True, ""
    if kind == "claude":
        return (bool(os.environ.get("ANTHROPIC_API_KEY")), "no ANTHROPIC_API_KEY")
    if kind == "gemini":
        return (bool(os.environ.get("GEMINI_API_KEY")), "no GEMINI_API_KEY")
    if kind == "nanobanana":
        if not os.environ.get("GEMINI_API_KEY"):
            return False, "no GEMINI_API_KEY"
        return (os.environ.get("NANO_BANANA_ENABLED") == "1", "awaiting billing approval (NANO_BANANA_ENABLED=0)")
    return False, f"unknown provider {kind}"


def personal_ok(kind: str, consent: bool = False) -> bool:
    """Body photos and try-on results: local always. An external provider only when this user's consent record
    (BODY_PHOTO_EXTERNAL_AI, checked by the API) says yes, AI_PERSONAL_EXTERNAL is not "0" (kill switch), and the
    provider does not train on inputs (Gemini/Nano Banana: paid tier only)."""
    if kind == "local":
        return True
    if not consent or os.environ.get("AI_PERSONAL_EXTERNAL") == "0":
        return False
    if kind in ("gemini", "nanobanana"):
        return os.environ.get("GEMINI_PAID") == "1"      # the free tier may train on inputs
    return kind == "claude"


def usable(kind: str, model: str, personal: bool, consent: bool = False) -> tuple[bool, str]:
    ok, why = configured(kind)
    if not ok:
        return False, why
    if personal and not personal_ok(kind, consent):
        return False, "personal photos stay local (no consent for external AI)"
    if kind != "local" and not BUDGET.allows("image" if kind == "nanobanana" else "text"):
        return False, f"spending cap reached (${BUDGET.spent():.2f} of ${BUDGET.limit:.2f})"
    h = _h(f"{kind}:{model}")
    if h.resting_until > time.time():
        return False, f"resting: {h.reason}"
    return True, ""


def _jpeg(img: Image.Image, side: int) -> bytes:
    im = img.convert("RGB")
    if max(im.size) > side:
        im = im.copy(); im.thumbnail((side, side), Image.LANCZOS)
    buf = io.BytesIO(); im.save(buf, "JPEG", quality=88)
    return buf.getvalue()


# ---- clients (created once, kept: no per-request connection setup) ----
_CLIENTS: dict[str, object] = {}


def _claude():
    if "claude" not in _CLIENTS:
        import anthropic
        _CLIENTS["claude"] = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"], max_retries=1, timeout=25)
    return _CLIENTS["claude"]


def _gemini():
    if "gemini" not in _CLIENTS:
        from google import genai
        _CLIENTS["gemini"] = genai.Client(api_key=os.environ["GEMINI_API_KEY"])
    return _CLIENTS["gemini"]


class ProviderDown(Exception):
    def __init__(self, reason: str, rest: str = "error"):
        super().__init__(reason)
        self.reason, self.rest = reason, rest


def _claude_json(model: str, prompt: str, schema: dict, images: list[bytes], max_tokens: int, h: Health) -> str:
    import anthropic
    content = [{"type": "image", "source": {"type": "base64", "media_type": "image/jpeg",
                                            "data": base64.b64encode(b).decode()}} for b in images]
    content.append({"type": "text", "text": prompt})
    try:
        r = _claude().messages.create(
            model=model, max_tokens=max_tokens, messages=[{"role": "user", "content": content}],
            thinking={"type": "disabled"},                      # short structured answers: lowest latency
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": schema}})
    except anthropic.APIStatusError as e:
        msg = str(getattr(e, "message", e))
        if "credit balance" in msg:
            raise ProviderDown("out of API credit", "credit")
        if e.status_code in (401, 403):
            raise ProviderDown("key rejected", "auth")
        raise ProviderDown(f"HTTP {e.status_code}")
    except anthropic.APIError as e:
        raise ProviderDown(type(e).__name__)
    if r.stop_reason == "refusal":
        raise ProviderDown("refused")
    h.tokens_in += r.usage.input_tokens; h.tokens_out += r.usage.output_tokens
    p = PRICES.get(model, (0, 0)); usd = (r.usage.input_tokens * p[0] + r.usage.output_tokens * p[1]) / 1e6
    h.cost_usd += usd; BUDGET.charge(model, usd)
    return "".join(b.text for b in r.content if getattr(b, "type", "") == "text")


def _gemini_json(model: str, prompt: str, schema: dict, images: list[bytes], max_tokens: int, h: Health) -> str:
    from google.genai import errors, types
    parts = [types.Part.from_bytes(data=b, mime_type="image/jpeg") for b in images] + [prompt]
    cfg = dict(response_mime_type="application/json", response_json_schema=schema, max_output_tokens=max_tokens,
               temperature=0.2)
    try:
        try:
            r = _gemini().models.generate_content(model=model, contents=parts, config=types.GenerateContentConfig(
                **cfg, thinking_config=types.ThinkingConfig(thinking_level=os.environ.get("GEMINI_THINKING", "minimal"))))
        except errors.ClientError as e:                 # a model without thinking levels: ask again without one
            if e.code != 400:
                raise
            r = _gemini().models.generate_content(model=model, contents=parts, config=types.GenerateContentConfig(**cfg))
    except errors.ClientError as e:
        if e.code in (401, 403) or "API key" in str(e):
            raise ProviderDown("key rejected", "auth")
        if e.code == 429:
            raise ProviderDown("free-tier rate limit")
        if e.code == 404:
            raise ProviderDown(f"model {model} not found", "auth")
        raise ProviderDown(f"HTTP {e.code}")
    except errors.APIError as e:
        raise ProviderDown(f"HTTP {getattr(e, 'code', '?')}")
    u = getattr(r, "usage_metadata", None)
    if u:
        ti = u.prompt_token_count or 0
        to = (u.candidates_token_count or 0) + (getattr(u, "thoughts_token_count", 0) or 0)
        h.tokens_in += ti; h.tokens_out += to
        p = PRICES.get(model, (0.30, 2.50))
        usd = (ti * p[0] + to * p[1]) / 1e6
    else:
        usd = Budget.RESERVE["text"]                     # unknown usage: count the worst case
    h.cost_usd += usd; BUDGET.charge(model, usd)
    return r.text or ""


def _nanobanana_image(model: str, prompt: str, images: list[bytes], h: Health, aspect: str | None = None) -> bytes:
    from google.genai import errors, types
    parts = [types.Part.from_bytes(data=b, mime_type="image/jpeg") for b in images] + [prompt]
    extra = {"image_config": types.ImageConfig(aspect_ratio=aspect)} if aspect else {}
    try:
        r = _gemini().models.generate_content(model=model, contents=parts, config=types.GenerateContentConfig(
            response_modalities=["IMAGE"], **extra))
    except errors.ClientError as e:
        if e.code in (401, 403):
            raise ProviderDown("key rejected or billing required", "auth")
        if e.code == 429:
            raise ProviderDown("quota")
        raise ProviderDown(f"HTTP {e.code}")
    for c in r.candidates or []:
        for p in (c.content.parts if c.content else []) or []:
            if getattr(p, "inline_data", None) and p.inline_data.data:
                u = getattr(r, "usage_metadata", None)
                usd = IMAGE_PRICE.get(model, Budget.RESERVE["image"]) + ((u.prompt_token_count or 0) * 0.5 / 1e6 if u else 0)
                h.images += 1; h.cost_usd += usd; h.last_usd = usd; BUDGET.charge(model, usd)
                return p.inline_data.data
    raise ProviderDown("no image returned")


def _run_once(key: str, fn: Callable[[], tuple]) -> tuple:
    """Request deduplication: identical calls in flight share one provider request."""
    with _LOCK:
        fut = _INFLIGHT.get(key)
        owner = fut is None
        if owner:
            fut = _INFLIGHT[key] = Future()
    if not owner:
        return fut.result(timeout=120)
    try:
        res = fn()
        fut.set_result(res)
        return res
    except BaseException as e:
        fut.set_exception(e)
        raise
    finally:
        with _LOCK:
            _INFLIGHT.pop(key, None)


def json_task(task: str, prompt: str, schema: dict, images: list[Image.Image] | None = None, *,
              local: Callable[[], str | None] | None = None, personal: bool = False, consent: bool = False, max_tokens: int = 500,
              image_side: int = 768, validate: Callable[[str], bool] | None = None) -> tuple[str | None, dict]:
    """Structured JSON answer for a task from the first usable provider. Returns (text, meta)."""
    imgs = [_jpeg(i, image_side) for i in (images or [])]
    providers = chain(task)
    key = cache.key("llm", task, json.dumps(providers), prompt, json.dumps(schema, sort_keys=True), *imgs, personal, consent)
    hit = RESULTS.get(key)
    if hit is not None:
        return hit[0], {**hit[1], "cached": True}

    def work():
        tried = []
        for kind, model in providers:
            ok, why = usable(kind, model, personal, consent)
            if not ok:
                tried.append(f"{kind}: {why}")
                continue
            name = f"{kind}:{model}" if model else kind
            h = _h(name)
            t = time.time()
            try:
                h.calls += 1
                if kind == "claude":
                    text = _claude_json(model, prompt, schema, imgs, max_tokens, h)
                elif kind == "gemini":
                    text = _gemini_json(model, prompt, schema, imgs, max_tokens, h)
                elif kind == "local":
                    text = local() if local else None
                    if text is None:
                        raise ProviderDown("local model unavailable (PC offline)")
                else:
                    raise ProviderDown(f"{kind} cannot answer JSON tasks")
                if validate is not None and not validate(text):
                    raise ProviderDown("answer did not validate")
                h.last_ms = int((time.time() - t) * 1000)
                meta = {"provider": kind, "model": model or "local", "ms": h.last_ms, "tried": tried, "cached": False}
                RESULTS.put(key, (text, meta))
                return text, meta
            except ProviderDown as e:
                h.failures += 1; h.reason = e.reason
                if kind != "local":
                    h.resting_until = time.time() + REST_S[e.rest]
                tried.append(f"{kind}: {e.reason}")
            except Exception as e:                      # never let one provider break the app
                h.failures += 1; h.reason = type(e).__name__
                if kind != "local":
                    h.resting_until = time.time() + REST_S["error"]
                tried.append(f"{kind}: {type(e).__name__}")
        return None, {"provider": None, "tried": tried, "cached": False}

    return _run_once(key, work)


def image_task(task: str, prompt: str, images: list[Image.Image], *, local: Callable[[], bytes | None],
               personal: bool = False, consent: bool = False, image_side: int = 1024,
               aspect: str | None = None) -> tuple[bytes | None, dict]:
    """Image generation for a task (premium product photo, body poses): Nano Banana when enabled, else local."""
    imgs = [_jpeg(i, image_side) for i in images]
    tried = []
    for kind, model in chain(task):
        ok, why = usable(kind, model, personal, consent)
        if not ok:
            tried.append(f"{kind}: {why}")
            continue
        h = _h(f"{kind}:{model}" if model else kind)
        t = time.time()
        try:
            h.calls += 1
            usd = 0.0
            if kind == "nanobanana":
                data = _nanobanana_image(model, prompt, imgs, h, aspect)
                usd = h.last_usd
            elif kind == "local":
                data = local()
                if data is None:
                    raise ProviderDown("local model unavailable (PC offline)")
            else:
                raise ProviderDown(f"{kind} cannot generate images")
            h.last_ms = int((time.time() - t) * 1000)
            return data, {"provider": kind, "model": model or "local", "ms": h.last_ms, "tried": tried, "usd": usd}
        except ProviderDown as e:
            h.failures += 1; h.reason = e.reason
            if kind != "local":
                h.resting_until = time.time() + REST_S[e.rest]
            tried.append(f"{kind}: {e.reason}")
        except Exception as e:
            h.failures += 1; h.reason = type(e).__name__
            tried.append(f"{kind}: {type(e).__name__}")
    return None, {"provider": None, "tried": tried}


def status() -> dict:
    """For /ai/providers: what each task would use now, and per-provider health and consumption."""
    tasks = {}
    for task in DEFAULTS:
        rows = []
        for kind, model in chain(task):
            ok, why = usable(kind, model, personal=False)
            rows.append({"provider": kind, "model": model or "local", "usable": ok, "why": why})
        tasks[task] = {"active": next((f"{r['provider']}:{r['model']}" for r in rows if r["usable"]), None), "chain": rows}
    return {"tasks": tasks, "providers": {k: vars(v) for k, v in HEALTH.items()},
            "budget": {"spent_usd": round(BUDGET.spent(), 4), "limit_usd": BUDGET.limit, "file": os.path.abspath(BUDGET.path)},
            "privacy": {"personal_external": "per user consent" if os.environ.get("AI_PERSONAL_EXTERNAL") != "0" else "off",
                        "gemini_paid": os.environ.get("GEMINI_PAID") == "1"}}


def digest(*parts) -> str:
    return hashlib.sha256(json.dumps(parts, sort_keys=True, default=str).encode()).hexdigest()[:16]
