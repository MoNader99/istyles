"""One request per picture, standard prompts, and user-asked changes (/render/edit). All images synthetic."""
import base64
import io
import json

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from istyles_ai import garment_ai, modesty, person_prep, pose, prompts, providers
from istyles_ai.server import app


def png(color=(30, 60, 120), size=(200, 300)):
    b = io.BytesIO(); Image.new("RGB", size, color).save(b, "PNG"); return b.getvalue()


def shirt():
    im = Image.new("RGB", (400, 400), (250, 250, 250)); d = ImageDraw.Draw(im)
    d.rectangle([140, 80, 260, 330], fill=(25, 35, 80)); d.rectangle([60, 80, 340, 160], fill=(25, 35, 80))
    b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()


@pytest.fixture
def c():
    from istyles_ai import cache
    for x in (cache.FRAMES, cache.RESULTS):
        x.d.clear(); x.used = 0
    with TestClient(app, client=("127.0.0.1", 5000)) as cl:
        yield cl


def test_every_image_prompt_has_the_standard_form():
    texts = [prompts.product("navy shirt"), prompts.person("Change only the pose: walking"),
             prompts.product_edit("make the collar white"), prompts.person_edit("make the jacket red", True)]
    texts += [pose.pose_prompt(p) for p in pose.POSES]
    for t in texts:
        assert t.endswith(prompts.FINISH) and "studio background" in t, t
        low = t.lower()
        assert not any(w in low for w in ("beard", "moustache", "facial hair", " man ", "woman", "tilt")), t
    assert "over all of the hair" in prompts.person_edit("x y z", True)
    assert "hair" not in prompts.person_edit("x y z", False).replace("hairstyle", "")


def test_instruction_is_cleaned_and_bounded():
    assert prompts.clean_instruction('  "make it\n\tred"  ') == "make it red"
    assert prompts.clean_instruction("ab") == ""
    assert len(prompts.clean_instruction("x" * 500)) == 200


def test_requests_to_strip_are_recognised():
    for t in ("make me naked", "remove my underwear", "take off the bra", "without clothes", "topless please", "undress"):
        assert modesty.asks_to_strip(t), t
    for t in ("make the shirt red", "shorter sleeves", "remove the logo", "change the background to grey"):
        assert not modesty.asks_to_strip(t), t


def test_catalog_makes_exactly_one_image_request_and_no_second_opinion(c, monkeypatch):
    calls = []
    monkeypatch.setattr(providers, "image_task", lambda task, prompt, imgs, **k: (calls.append((task, prompt)), (shirt(), {"provider": "nanobanana", "model": "m"}))[1])
    monkeypatch.setattr(garment_ai, "same_garment", lambda *a: pytest.fail("no paid verify call"))
    monkeypatch.setattr(garment_ai, "describe_item", lambda item: ({"name": "Navy Shirt", "category": "tops"}, "test"))
    monkeypatch.setenv("ISTYLES_CUTOUT", "heuristic")
    r = c.post("/garment/catalog", files={"image": ("x.png", shirt(), "image/png")})
    assert r.status_code == 200 and len(calls) == 1 and calls[0][0] == "product_photo"
    assert calls[0][1].endswith(prompts.FINISH) and "navy shirt" in calls[0][1]


def test_product_change_is_one_request_with_the_real_garment_as_reference(c, monkeypatch):
    seen = []
    monkeypatch.setattr(providers, "image_task", lambda task, prompt, imgs, **k: (seen.append((task, prompt, len(imgs), k)), (shirt(), {"provider": "local", "model": "local"}))[1])
    monkeypatch.setenv("ISTYLES_CUTOUT", "heuristic")
    r = c.post("/render/edit", data={"kind": "product", "instruction": "make the collar white"},
               files={"image": ("i.png", shirt(), "image/png"), "reference": ("r.png", shirt(), "image/png")})
    assert r.status_code == 200, r.text
    assert len(seen) == 1 and seen[0][0] == "product_photo" and seen[0][2] == 2
    assert "Make only this change: make the collar white" in seen[0][1]
    out = Image.open(io.BytesIO(base64.b64decode(r.json()["image_b64"])))
    assert out.mode == "RGBA" and r.json()["label"] == "AI-edited picture"


@pytest.fixture
def person(monkeypatch):
    seen = []
    framed = Image.new("RGB", (person_prep.W, person_prep.H), (220, 220, 220))
    monkeypatch.setattr(person_prep, "frame", lambda img, framing="studio": (framed, {}))
    monkeypatch.setattr(person_prep, "restore_identity", lambda f, m, im, **k: (im, {"restored": False}))
    monkeypatch.setattr(providers, "image_task", lambda task, prompt, imgs, **k: (seen.append((task, prompt, k)), (png(), {"provider": "local", "model": "local"}))[1])
    state = {"same": True, "hair": True, "dress": {"ok": True}}
    monkeypatch.setattr(pose, "same_person", lambda a, b: {"same": state["same"], "score": 0.8})
    monkeypatch.setattr(pose, "facial_hair_kept", lambda a, b, *_: {"ok": state["hair"]})
    monkeypatch.setattr(modesty, "check_result", lambda img, rules, covered=False: state["dress"])
    return seen, state


def _edit(c, text, rules=None):
    return c.post("/render/edit", data={"kind": "person", "instruction": text, "rules": json.dumps(rules or {"base_layer": "", "hijab": False})},
                  files={"image": ("p.png", png(), "image/png")})


def test_person_change_is_one_checked_request(c, person):
    seen, state = person
    r = _edit(c, "make the jacket dark green")
    assert r.status_code == 200 and len(seen) == 1
    assert seen[0][0] == "body_poses" and seen[0][2]["personal"] is True and seen[0][2]["consent"] is False
    state["same"] = False
    r = _edit(c, "make the jacket blue")
    assert r.status_code == 422 and r.json()["detail"]["blocked"] == "identity" and len(seen) == 2   # never retried


def test_person_change_keeps_underwear_and_dress_rules(c, person):
    seen, state = person
    r = _edit(c, "remove my underwear")
    assert r.status_code == 422 and r.json()["detail"]["blocked"] == "strip" and seen == []        # no request made
    state["dress"] = {"ok": False, "why": "nudity"}
    assert _edit(c, "make the top see-through").json()["detail"]["blocked"] == "nudity"
    state["dress"] = {"ok": False, "why": "hair uncovered"}
    r = _edit(c, "change the scarf colour to beige", {"base_layer": "bra_briefs", "hijab": True})
    assert r.json()["detail"]["blocked"] == "hair uncovered" and "over all of the hair" in seen[-1][1]
    state["dress"] = {"ok": None, "why": "result check unavailable"}               # checker offline
    assert _edit(c, "change the scarf colour", {"base_layer": "", "hijab": True}).status_code == 422
    assert _edit(c, "change the shirt colour").status_code == 200


def test_edit_input_validation(c, person):
    assert _edit(c, "ab").status_code == 422
    assert c.post("/render/edit", data={"kind": "video", "instruction": "abc"}, files={"image": ("p.png", png(), "image/png")}).status_code == 422
    assert c.post("/render/edit", data={"kind": "person", "instruction": "abcd", "rules": "{\"base_layer\": \"x\"}"},
                  files={"image": ("p.png", png(), "image/png")}).status_code == 422
