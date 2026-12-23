"""Pose words, retake advice, suggestion checks and endpoint validation. Synthetic landmarks: no model needed."""
import io

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from istyles_ai import pose as P
from istyles_ai.server import app

W, H = 600, 1000


def body(wrists=((380, 620), (220, 620)), elbows=((370, 470), (230, 470)), shoulders=((360, 300), (240, 300)),
         ankles=((340, 950), (260, 950)), nose_vis=0.99):
    a = np.zeros((33, 4)); a[:, 2] = 0.99; a[:, 3] = 0.99
    a[P.NOSE, :2] = (300, 200); a[P.NOSE, 2] = nose_vis
    a[P.L_EYE, :2] = (315, 190); a[P.R_EYE, :2] = (285, 190); a[P.L_EYE, 2] = a[P.R_EYE, 2] = nose_vis
    a[P.L_SH, :2], a[P.R_SH, :2] = shoulders
    a[P.L_EL, :2], a[P.R_EL, :2] = elbows
    a[P.L_WR, :2], a[P.R_WR, :2] = wrists
    a[P.L_HIP, :2], a[P.R_HIP, :2] = (340, 560), (260, 560)
    a[P.L_KN, :2], a[P.R_KN, :2] = (340, 760), (260, 760)
    a[P.L_AN, :2], a[P.R_AN, :2] = ankles
    return a


def test_front_relaxed():
    d = P.describe(body(), W, H)
    assert d["facing"] == "front" and d["arms"] == "relaxed" and d["full_body"] and P.POSES["front_relaxed"]["check"](d)


def test_hands_in_pockets_is_not_hands_on_hips():
    d = P.describe(body(wrists=((345, 540), (255, 540)), elbows=((395, 430), (205, 430))), W, H)   # elbows 0.15 torso out
    assert d["arms"] == "hands_at_hips"
    d = P.describe(body(wrists=((350, 545), (250, 545)), elbows=((450, 430), (150, 430))), W, H)   # elbows well out
    assert d["arms"] == "hands_on_hips"


def test_crossed_raised_side_and_back():
    assert P.describe(body(wrists=((270, 420), (330, 420))), W, H)["arms"] == "crossed"
    assert P.describe(body(wrists=((380, 150), (220, 150))), W, H)["arms"] == "raised"
    assert P.describe(body(shoulders=((310, 300), (290, 300))), W, H)["facing"] == "side"
    assert P.describe(body(nose_vis=0.1), W, H)["facing"] == "back"


def test_detect_advice(monkeypatch):
    monkeypatch.setattr(P, "landmarks", lambda img: [body(ankles=((340, 1100), (260, 1100)), wrists=((270, 420), (330, 420)))])
    d = P.detect(Image.new("RGB", (W, H)))
    assert d["issues"] == ["feet_cut_off", "arms_cover_body"] and len(d["advice"]) == 2
    monkeypatch.setattr(P, "landmarks", lambda img: [])
    assert P.detect(Image.new("RGB", (W, H)))["issues"] == ["no_body"]


def test_suggestion_needs_pose_and_same_person(monkeypatch):
    monkeypatch.setattr(P, "detect", lambda img: {"found": True, **P.describe(body(), W, H)})
    monkeypatch.setattr(P, "same_person", lambda a, b: {"score": 0.8, "same": True})
    img = Image.new("RGB", (W, H))
    assert P.check_suggestion(img, img, "front_relaxed")["usable"] is True
    assert P.check_suggestion(img, img, "hands_on_hips")["usable"] is False          # asked pose not shown
    monkeypatch.setattr(P, "same_person", lambda a, b: {"score": 0.1, "same": False})
    assert P.check_suggestion(img, img, "front_relaxed")["usable"] is False          # someone else's face


def test_prompt_keeps_person_and_clothes():
    t = P.pose_prompt("walking")
    assert "exact same person" in t and "same clothes" in t and "mid-step" in t


def test_poses_endpoint_rejects_unknown_poses():
    buf = io.BytesIO(); Image.new("RGB", (64, 64)).save(buf, "PNG")
    with TestClient(app, client=("127.0.0.1", 5000)) as c:
        r = c.post("/render/poses", data={"poses": "backflip"}, files={"person": ("p.png", buf.getvalue())})
    assert r.status_code == 422


@pytest.mark.skipif(not P.available(), reason="pose model not downloaded")
def test_real_model_finds_no_body_on_blank_image():
    assert P.detect(Image.new("RGB", (400, 800), (240, 240, 240)))["issues"] == ["no_body"]
