"""Pose words, retake advice, suggestion checks and endpoint validation. Synthetic landmarks: no model needed."""
import base64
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
    monkeypatch.setattr(P, "facial_hair_kept", lambda a, b: {"ok": True, "change": 0.0})
    monkeypatch.setattr(P, "legs_seen", lambda img, mask=None: 2)
    img = Image.new("RGB", (W, H))
    assert P.check_suggestion(img, img, "front_relaxed")["usable"] is True
    monkeypatch.setattr(P, "legs_seen", lambda img, mask=None: 3)
    r = P.check_suggestion(img, img, "front_relaxed")
    assert r["usable"] is False and r["why"] == "an extra leg was drawn"             # a third leg is never shown
    monkeypatch.setattr(P, "legs_seen", lambda img, mask=None: 2)
    assert P.check_suggestion(img, img, "hands_on_hips")["usable"] is False          # asked pose not shown
    monkeypatch.setattr(P, "same_person", lambda a, b: {"score": 0.1, "same": False})
    assert P.check_suggestion(img, img, "front_relaxed")["usable"] is False          # someone else's face
    monkeypatch.setattr(P, "same_person", lambda a, b: {"score": 0.9, "same": True})
    monkeypatch.setattr(P, "facial_hair_kept", lambda a, b: {"ok": False, "why": "facial hair added"})
    assert P.check_suggestion(img, img, "front_relaxed")["usable"] is False          # same face, but a beard added
    monkeypatch.setattr(P, "facial_hair_kept", lambda a, b: {"ok": None, "why": "no face found"})
    assert P.check_suggestion(img, img, "front_relaxed")["usable"] is False          # unknown is not a pass


def test_prompt_asks_for_a_level_face_to_the_camera_for_everyone():
    for pid in P.POSES:
        t = P.pose_prompt(pid)
        assert "straight and upright" in t and "looking directly into the camera" in t
        assert "tilt" not in t                     # naming it ("not tilted") made the model tilt heads
        assert "exact same person" in t                                                # no gendered words (see above)


def test_prompt_never_names_facial_hair():
    # "beard" in the prompt put beards on women (2026-12-23): no pose prompt may name features the photo may lack
    for pid in P.POSES:
        t = P.pose_prompt(pid).lower()
        assert not any(w in t for w in ("beard", "moustache", "mustache", "facial hair", "stubble", " man", "woman"))


FIX = __import__("pathlib").Path(__file__).parent / "fixtures" / "facial_hair"


@pytest.mark.skipif(not __import__("os").path.exists(__import__("istyles_ai.person_prep", fromlist=["YUNET"]).YUNET),
                    reason="face detector not downloaded")
def test_real_faces_beard_added_to_clean_shaven_woman_is_rejected():
    # synthetic fixtures (fictional person, local FLUX): the outputs of the old "beard" prompt and of the fixed one
    woman = Image.open(FIX / "SCENARIO-clean-shaven-woman.jpg")
    for f in ("SCENARIO-woman-beard-added.jpg", "SCENARIO-woman-beard-added-2.jpg"):
        r = P.facial_hair_kept(woman, Image.open(FIX / f))
        assert r["ok"] is False and r["why"] == "facial hair added", (f, r)
    for f in ("SCENARIO-woman-fixed.jpg", "SCENARIO-woman-fixed-2.jpg"):
        assert P.facial_hair_kept(woman, Image.open(FIX / f))["ok"] is True, f
    assert P.facial_hair_kept(woman, woman)["change"] == 0
    assert P.facial_hair_kept(woman, Image.new("RGB", (400, 600)))["ok"] is None


def test_prompt_keeps_person_and_clothes():
    t = P.pose_prompt("walking")
    assert "exact same person" in t and "same clothes" in t and "mid-step" in t


def test_poses_endpoint_rejects_unknown_poses():
    buf = io.BytesIO(); Image.new("RGB", (64, 64)).save(buf, "PNG")
    with TestClient(app, client=("127.0.0.1", 5000)) as c:
        r = c.post("/render/poses", data={"poses": "backflip"}, files={"person": ("p.png", buf.getvalue())})
    assert r.status_code == 422


def test_poses_endpoint_is_an_outage_when_no_model_can_render(monkeypatch):
    from istyles_ai import person_prep, providers
    monkeypatch.setattr(person_prep, "frame", lambda img, mode: (img, {"hires": None}))
    monkeypatch.setattr(P, "detect", lambda img: {"found": False})
    monkeypatch.setattr(providers, "image_task", lambda *a, **k: (None, {"tried": ["local:offline"]}))
    buf = io.BytesIO(); Image.new("RGB", (64, 64)).save(buf, "PNG")
    with TestClient(app, client=("127.0.0.1", 5000)) as c:
        r = c.post("/render/poses", data={"poses": "walking", "seed": "987"}, files={"person": ("p.png", buf.getvalue())})
    assert r.status_code == 503 and "offline" in r.text


@pytest.mark.skipif(not P.available(), reason="pose model not downloaded")
def test_real_model_finds_no_body_on_blank_image():
    assert P.detect(Image.new("RGB", (400, 800), (240, 240, 240)))["issues"] == ["no_body"]



def test_studio_photo_needs_a_close_face_match(monkeypatch):
    from istyles_ai import person_prep, providers
    buf = io.BytesIO(); Image.new("RGB", (64, 96), (200, 200, 200)).save(buf, "PNG"); out = buf.getvalue()
    monkeypatch.setattr(person_prep, "frame", lambda img, mode: (img, {"hires": None}))
    monkeypatch.setattr(person_prep, "restage", lambda img: img)
    monkeypatch.setattr(P, "detect", lambda img: {"found": False})
    prompts_seen = []
    monkeypatch.setattr(providers, "image_task", lambda kind, prompt, *a, **k: (prompts_seen.append(prompt) or out, {"provider": "external"}))
    monkeypatch.setattr(P, "check_suggestion", lambda o, g, pid: {"usable": True, "identity": {"same": True, "score": 0.64}})
    def ask(studio, seed):
        with TestClient(app, client=("127.0.0.1", 5000)) as c:
            return c.post("/render/poses", data={"poses": "hands_in_pockets", "studio": str(studio).lower(), "seed": str(seed),
                                                 "body": '{"heightCm": 165, "weightKg": 60}'},
                          files={"person": ("p.png", out)}).json()
    plain, studio = ask(False, 501), ask(True, 502)
    assert len(plain["poses"]) == 1 and "slim build" in prompts_seen[0] and "t-shirt" not in prompts_seen[0]
    assert studio["poses"] == [] and "face match" in studio["rejected"][0]["why"]
    assert "fitted crew-neck t-shirt" in prompts_seen[1] and "sunglasses taken off" in prompts_seen[1]


def test_the_paid_studio_photo_gets_the_face_close_up_its_prompt_names(monkeypatch):
    # the prompt says "image 2 is a close-up of this person's face": the external model was sent image 1 only
    from istyles_ai import person_prep, providers
    buf = io.BytesIO(); Image.new("RGB", (256, 384), (200, 200, 200)).save(buf, "PNG"); out = buf.getvalue()
    monkeypatch.setattr(person_prep, "frame", lambda img, mode: (img, {"hires": None, "face": (100, 40, 60, 60)}))
    monkeypatch.setattr(person_prep, "restage", lambda img: img)
    monkeypatch.setattr(P, "detect", lambda img: {"found": False})
    seen = []
    monkeypatch.setattr(providers, "image_task", lambda kind, prompt, imgs, **k: (seen.append((prompt, len(imgs))) or out, {"provider": "external"}))
    monkeypatch.setattr(P, "check_suggestion", lambda o, g, pid: {"usable": True, "identity": {"same": True, "score": 0.7}})
    with TestClient(app, client=("127.0.0.1", 5000)) as c:
        c.post("/render/poses", data={"studio": "true", "seed": "777", "external_consent": "true"}, files={"person": ("p.png", out)})
    assert seen and "Image 2 is a close-up" in seen[0][0] and seen[0][1] == 2


def test_a_rejected_paid_studio_photo_is_drawn_again_on_the_pc(monkeypatch):
    from istyles_ai import gpu, person_prep, providers, render
    buf = io.BytesIO(); Image.new("RGB", (256, 384), (200, 200, 200)).save(buf, "PNG"); out = buf.getvalue()
    monkeypatch.setattr(person_prep, "frame", lambda img, mode: (img, {"hires": None, "face": (100, 40, 60, 60)}))
    monkeypatch.setattr(person_prep, "restage", lambda img: img)
    monkeypatch.setattr(person_prep, "natural_or_restored", lambda f, m, g: (g, {"natural": True}))
    monkeypatch.setattr(P, "detect", lambda img: {"found": False})
    monkeypatch.setattr(providers, "image_task", lambda kind, prompt, imgs, **k: (out, {"provider": "nanobanana", "model": "nb"}))
    monkeypatch.setattr(gpu, "available", lambda cap: True)
    monkeypatch.setattr(render.BROKER, "run_sync", lambda job, timeout=None: {"images": [{"png_b64": base64.b64encode(out).decode()}]})
    scores = [0.54, 0.7]        # the paid face drifted; the PC's is a close match
    monkeypatch.setattr(P, "check_suggestion", lambda o, g, pid: {"usable": True, "identity": {"same": True, "score": scores.pop(0)}})
    with TestClient(app, client=("127.0.0.1", 5000)) as c:
        r = c.post("/render/poses", data={"studio": "true", "seed": "778", "external_consent": "true"}, files={"person": ("p.png", out)}).json()
    assert len(r["poses"]) == 1 and r["poses"][0]["provider"] == "local" and "face match 0.54" in r["poses"][0]["paid_rejected"]


def test_women_and_men_get_their_own_poses_and_unknown_stays_neutral():
    # 2026-12-24: one neutral wording made women stand like men. The profile's base layer picks the wording; the arm
    # position (and so the MediaPipe check) is the same for both.
    assert P.sex_of("bra_briefs") == "woman" and P.sex_of("boxers") == "man" and P.sex_of("") == "" and P.sex_of("x") == ""
    for pid in P.POSES:
        w, m, n = P.pose_words(pid, "woman"), P.pose_words(pid, "man"), P.pose_words(pid, "")
        assert len({w, m, n}) == 3, pid
        assert n == P.POSES[pid]["words"]
        for t in (w, m, P.pose_prompt(pid, sex="woman"), P.pose_prompt(pid, sex="man")):
            assert not any(x in t.lower() for x in ("beard", "moustache", "mustache", "facial hair", "stubble"))
    assert "hips tilt gently" in P.pose_words("front_relaxed", "woman")
    for pid in P.POSES:       # a bent knee made women kick a leg up (2026-12-24): feet stay on the floor
        assert "knee" not in P.pose_words(pid, "woman") and (pid == "walking" or "feet flat" in P.pose_words(pid, "woman"))
    assert "shoulder-width" in P.pose_words("front_relaxed", "man")


def _figure(legs: int, w=400, h=1000):
    import numpy as np
    m = np.zeros((h, w), np.uint8)
    m[40:560, 140:260] = 255                                   # head and body
    xs = np.linspace(150, 250, legs) if legs > 1 else [200]
    for x in xs:
        m[560:980, int(x) - 12:int(x) + 12] = 255              # legs down to the soles
    return m


def test_legs_seen_counts_the_legs_of_the_silhouette():
    img = Image.new("RGB", (400, 1000))
    assert P.legs_seen(img, _figure(2)) == 2
    assert P.legs_seen(img, _figure(3)) == 3                   # the extra leg of 2026-12-24
    assert P.legs_seen(img, _figure(1)) == 1                   # feet together or a long dress: not an error
    assert P.legs_seen(img, np.zeros((1000, 400), np.uint8)) is None
