"""/garment/front: the garment worn by an invisible mannequin (Nano Banana), garment-only photos, cached."""
import io
import os

import numpy as np
from PIL import Image, ImageDraw
from fastapi.testclient import TestClient

from istyles_ai import garment_ai as G, providers
from istyles_ai.server import app

c = TestClient(app)
FIX = os.path.join(os.path.dirname(__file__), "fixtures", "hair")


def png(img: Image.Image) -> bytes:
    b = io.BytesIO(); img.save(b, "PNG"); return b.getvalue()


def shirt(color=(30, 60, 140), bg=(236, 233, 228), size=(400, 520)) -> Image.Image:
    img = Image.new("RGB", size, bg)
    d = ImageDraw.Draw(img)
    d.rectangle([150, 90, 250, 430], fill=color)
    d.rectangle([70, 90, 330, 180], fill=color)
    return img


def fake_provider(monkeypatch, calls, out=None):
    """image_task stand-in: records each request and answers with a ghost-mannequin-like picture (or nothing)."""
    def task(name, prompt, images, **kw):
        calls.append({"task": name, "prompt": prompt, "images": images, **kw})
        if out is False:
            return None, {"provider": None, "tried": ["nanobanana: spending cap reached ($18.00 of $18.00)"]}
        return png(out or shirt(bg=(255, 255, 255), size=(512, 768))), {"provider": "nanobanana", "model": "gemini-nano-banana-2.1",
                                                                          "ms": 9000, "tried": [], "usd": 0.0341}
    monkeypatch.setattr(G.providers, "image_task", task)
    monkeypatch.setattr(G, "item_mask", lambda img: (
        (np.asarray(img.convert("L")) < 200).astype(np.uint8) * 255, "birefnet (test)"))


def test_front_view_is_one_paid_request_then_cached(monkeypatch):
    calls = []
    fake_provider(monkeypatch, calls)
    photo = png(shirt(color=(31, 61, 141)))       # bytes unique to this test: the result cache is shared
    r = c.post("/garment/front", files={"image": ("x.png", photo, "image/png")}, data={"kind": "top"})
    assert r.status_code == 200 and r.headers["content-type"] == "image/png"
    assert r.headers["x-front-source"] == "gemini-nano-banana-2.1 (nanobanana)"
    assert r.headers["x-cost-usd"] == "0.0341" and r.headers["x-cached"] == "0"
    out = Image.open(io.BytesIO(r.content))
    assert out.mode == "RGBA" and out.size == (512, 768)
    a = np.asarray(out.getchannel("A"))
    assert a[5, 5] == 0 and a[300, 200] == 255                      # white background gone, garment kept
    assert len(calls) == 1 and calls[0]["task"] == "garment_front" and calls[0]["aspect"] == "2:3"
    assert calls[0]["prompt"] == G.FRONT_PROMPT and "invisible ghost mannequin" in G.FRONT_PROMPT
    sent = calls[0]["images"][0]
    assert sent.getpixel((2, 2)) == (255, 255, 255)                 # the isolated item on white, not the room
    again = c.post("/garment/front", files={"image": ("x.png", photo, "image/png")}, data={"kind": "top"})
    assert again.status_code == 200 and again.headers["x-cached"] == "1" and again.headers["x-cost-usd"] == "0"
    assert again.content == r.content and len(calls) == 1          # no second paid request


def test_a_photo_with_a_face_is_never_sent(monkeypatch):
    calls = []
    fake_provider(monkeypatch, calls)
    face = open(os.path.join(FIX, "SCENARIO-hair-uncovered.jpg"), "rb").read()
    r = c.post("/garment/front", files={"image": ("p.jpg", face, "image/jpeg")}, data={"kind": "top"})
    assert r.status_code == 422 and "person" in r.json()["detail"]
    assert calls == []


def test_shoes_and_unknown_kinds_are_refused_before_anything_runs(monkeypatch):
    calls = []
    fake_provider(monkeypatch, calls)
    for kind in ("shoes", "bag", ""):
        r = c.post("/garment/front", files={"image": ("x.png", png(shirt()), "image/png")}, data={"kind": kind})
        assert r.status_code == 422, kind
    assert calls == []


def test_no_image_provider_is_503(monkeypatch):
    calls = []
    fake_provider(monkeypatch, calls, out=False)
    r = c.post("/garment/front", files={"image": ("x.png", png(shirt(color=(32, 62, 142))), "image/png")}, data={"kind": "dress"})
    assert r.status_code == 503 and "spending cap" in r.json()["detail"]


def test_a_generated_picture_without_a_garment_is_502_and_says_what_it_cost(monkeypatch):
    calls = []
    fake_provider(monkeypatch, calls, out=Image.new("RGB", (512, 768), (255, 255, 255)))
    r = c.post("/garment/front", files={"image": ("x.png", png(shirt(color=(33, 63, 143))), "image/png")}, data={"kind": "skirt"})
    assert r.status_code == 502 and r.headers["x-cost-usd"] == "0.0341"


def test_the_paid_front_chain_has_no_local_fallback_and_passes_the_aspect(monkeypatch):
    assert providers.chain("garment_front") == [("nanobanana", "gemini-nano-banana-2.1")]
    seen = {}
    monkeypatch.setattr(providers, "usable", lambda *a, **k: (True, ""))

    def nb(model, prompt, imgs, h, aspect=None):
        seen["aspect"] = aspect
        h.last_usd = 0.034
        return png(shirt())
    monkeypatch.setattr(providers, "_nanobanana_image", nb)
    out, meta = providers.image_task("garment_front", "p", [shirt()], local=lambda: None, aspect="2:3")
    assert out and seen["aspect"] == "2:3" and meta["usd"] == 0.034 and meta["provider"] == "nanobanana"
