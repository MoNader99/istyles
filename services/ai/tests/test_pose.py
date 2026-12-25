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
    monkeypatch.setattr(P, "facial_hair_kept", lambda a, b, *_: {"ok": True, "change": 0.0})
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
    monkeypatch.setattr(P, "facial_hair_kept", lambda a, b, *_: {"ok": False, "why": "facial hair added"})
    assert P.check_suggestion(img, img, "front_relaxed")["usable"] is False          # same face, but a beard added
    monkeypatch.setattr(P, "facial_hair_kept", lambda a, b, *_: {"ok": None, "why": "no face found"})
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
    monkeypatch.setattr(P, "check_suggestion", lambda o, g, pid, **_: {"usable": True, "identity": {"same": True, "score": 0.64}})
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
    monkeypatch.setattr(P, "check_suggestion", lambda o, g, pid, **_: {"usable": True, "identity": {"same": True, "score": 0.7}})
    with TestClient(app, client=("127.0.0.1", 5000)) as c:
        c.post("/render/poses", data={"studio": "true", "seed": "777", "external_consent": "true"}, files={"person": ("p.png", out)})
    assert seen and "Image 2 is a close-up" in seen[0][0] and seen[0][1] == 2


def test_a_rejected_paid_studio_photo_is_drawn_again_on_the_pc(monkeypatch):
    from istyles_ai import gpu, person_prep, providers, render
    buf = io.BytesIO(); Image.new("RGB", (256, 384), (200, 200, 200)).save(buf, "PNG"); out = buf.getvalue()
    monkeypatch.setattr(person_prep, "frame", lambda img, mode: (img, {"hires": None, "face": (100, 40, 60, 60)}))
    monkeypatch.setattr(person_prep, "restage", lambda img: img)
    monkeypatch.setattr(person_prep, "natural_or_restored", lambda f, m, g, **_: (g, {"natural": True}))
    monkeypatch.setattr(P, "detect", lambda img: {"found": False})
    monkeypatch.setattr(providers, "image_task", lambda kind, prompt, imgs, **k: (out, {"provider": "nanobanana", "model": "nb"}))
    monkeypatch.setattr(gpu, "available", lambda cap: True)
    monkeypatch.setattr(render.BROKER, "run_sync", lambda job, timeout=None: {"images": [{"png_b64": base64.b64encode(out).decode()}]})
    scores = [0.54, 0.7]        # the paid face drifted; the PC's is a close match
    monkeypatch.setattr(P, "check_suggestion", lambda o, g, pid, **_: {"usable": True, "identity": {"same": True, "score": scores.pop(0)}})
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


def test_a_turned_or_covered_face_is_not_compared_for_facial_hair(monkeypatch):
    # The founder's bearded mirror selfie (face turned, phone over one cheek) read as clean-shaven (0.82): his real beard
    # in every studio photo was rejected as "added" (2026-12-25). Without both cheeks in view there is no fair
    # comparison: a man's profile passes (the identity check still decides); any other face must not look bearded.
    readings = {"photo": (0.82, False), "bearded": (0.41, True), "clean": (0.86, True)}
    monkeypatch.setattr(P, "_chin_reading", lambda im: readings[im.info["k"]])

    def img(k):
        im = Image.new("RGB", (8, 8)); im.info["k"] = k; return im
    assert P.facial_hair_kept(img("photo"), img("bearded"), beard_possible=True)["ok"] is True
    r = P.facial_hair_kept(img("photo"), img("bearded"))                  # a woman's, a child's or an unknown profile
    assert r["ok"] is False and r["why"] == "facial hair added"
    assert P.facial_hair_kept(img("photo"), img("clean"))["ok"] is True
    readings["photo"] = (0.86, True)                                      # front-on photo: compared as before
    r = P.facial_hair_kept(img("photo"), img("bearded"), beard_possible=True)
    assert r["ok"] is False and r["why"] == "facial hair added" and r["change"] == -0.45


@pytest.mark.skipif(not __import__("os").path.exists(__import__("istyles_ai.person_prep", fromlist=["YUNET"]).YUNET),
                    reason="face detector not downloaded")
def test_front_on_faces_have_both_cheeks_in_view():
    for f in sorted(FIX.glob("SCENARIO-*.jpg")):
        assert P._chin_reading(Image.open(f).convert("RGB"))[1] is True, f.name
    # face boxes measured on real photos (not kept): the cheek boxes as a share of the face width were 0.50/0.02 on a
    # mirror selfie with the head turned, 0.56/-0.04 with a phone over the mouth, 0.10/0.42 for a tiny far-away face,
    # 0.25/0.27 on a front-on night photo
    assert P.both_cheeks(0, 100, 74) is False and P.both_cheeks(0, 100, 80) is False
    assert P.both_cheeks(0, 100, 49) is True and P.both_cheeks(0, 100, 34) is False


def test_the_studio_photo_tells_the_checks_whether_a_beard_is_possible(monkeypatch):
    from istyles_ai import person_prep, providers
    buf = io.BytesIO(); Image.new("RGB", (64, 96), (200, 200, 200)).save(buf, "PNG"); out = buf.getvalue()
    monkeypatch.setattr(person_prep, "frame", lambda img, mode: (img, {"hires": None}))
    monkeypatch.setattr(person_prep, "restage", lambda img: img)
    monkeypatch.setattr(providers, "image_task", lambda *a, **k: (out, {"provider": "local", "model": "local"}))
    seen = []
    monkeypatch.setattr(person_prep, "natural_or_restored", lambda f, m, g, **k: (seen.append(("natural", k)) or g, {"natural": True}))
    monkeypatch.setattr(P, "check_suggestion", lambda o, g, pid, **k: seen.append(("check", k)) or {"usable": False, "identity": {}})
    for rules, want in (({"base_layer": "boxers"}, True), ({"base_layer": "bra_briefs"}, False), ({"base_layer": ""}, False),
                        ({"base_layer": "boxers", "child": True}, False)):
        seen.clear()
        with TestClient(app, client=("127.0.0.1", 5000)) as c:
            c.post("/render/poses", data={"poses": "studio", "studio": "true", "seed": str(600 + len(rules)), "rules": __import__("json").dumps(rules)},
                   files={"person": ("p.png", out)})
        assert seen and all(k == {"beard_possible": want} for _, k in seen), (rules, seen)


def test_the_studio_photo_is_drawn_several_times_and_the_closest_face_is_kept(monkeypatch):
    # 2026-12-25: his gym selfie's studio photo scored 0.82 with one seed and 0.43 with the next. STUDIO_DRAWS=3 draws
    # three and the best usable face wins (the app draws one: three took ~2 min, see the test below).
    from istyles_ai import gpu, person_prep, physique, providers, render
    monkeypatch.setattr(physique, "read", lambda img: {})
    monkeypatch.setattr(render, "STUDIO_DRAWS", 3)
    imgs = []
    for shade in (10, 20, 30):
        b = io.BytesIO(); Image.new("RGB", (64, 96), (shade, shade, shade)).save(b, "PNG"); imgs.append(b.getvalue())
    out = imgs[0]
    monkeypatch.setattr(person_prep, "frame", lambda img, mode: (img, {"hires": None}))
    monkeypatch.setattr(person_prep, "restage", lambda img: img)
    monkeypatch.setattr(person_prep, "natural_or_restored", lambda f, m, g, **_: (g, {"natural": True}))
    monkeypatch.setattr(P, "detect", lambda img: {"found": False})
    monkeypatch.setattr(gpu, "available", lambda cap: True)
    monkeypatch.setattr(providers, "image_task", lambda kind, prompt, imgs_, local=None, **k: (local(), {"provider": "local", "model": "flux"}))
    jobs = []
    monkeypatch.setattr(render.BROKER, "run_sync", lambda job, timeout=None: jobs.append(job) or
                        {"images": [{"png_b64": base64.b64encode(i).decode()} for i in imgs[:len(job.seeds)]]})
    face = {10: 0.40, 20: 0.52, 30: 0.49}          # by the drawing's shade: the second is the closest match
    monkeypatch.setattr(P, "check_suggestion", lambda o, g, pid, **_: {"usable": True, "identity": {"same": True, "score": face[g.getpixel((0, 0))[0]]}})
    with TestClient(app, client=("127.0.0.1", 5000)) as c:
        r = c.post("/render/poses", data={"studio": "true", "seed": "8"}, files={"person": ("p.png", out)}).json()
    assert jobs and jobs[0].seeds == [8, 9, 10] and jobs[0].timeout >= 400
    assert len(r["poses"]) == 1 and r["poses"][0]["draws"] == 3 and r["poses"][0]["face_margin"] == 0.07
    assert Image.open(io.BytesIO(base64.b64decode(r["poses"][0]["image_b64"]))).convert("RGB").getpixel((0, 0))[0] == 20
    assert r["rejected"] == []
    face.update({20: 0.30, 30: 0.31})               # none close enough: rejected, never a loose match
    with TestClient(app, client=("127.0.0.1", 5000)) as c:
        r = c.post("/render/poses", data={"studio": "true", "seed": "15"}, files={"person": ("p.png", out)}).json()
    assert r["poses"] == [] and "face match" in r["rejected"][0]["why"]


def test_a_studio_photo_that_draws_the_body_heavier_than_the_photo_is_rejected(monkeypatch):
    from istyles_ai import gpu, person_prep, physique, providers, render
    b = io.BytesIO(); Image.new("RGB", (64, 96), (10, 10, 10)).save(b, "PNG"); out = b.getvalue()
    reads = [{"over": False}, {"build": "plus-size"}, {"over": False}]      # the photo, then the two drawings
    monkeypatch.setattr(physique, "read", lambda img: reads.pop(0))
    monkeypatch.setattr(render, "STUDIO_DRAWS", 2)
    monkeypatch.setattr(person_prep, "frame", lambda img, mode: (img, {"hires": None}))
    monkeypatch.setattr(person_prep, "restage", lambda img: img)
    monkeypatch.setattr(person_prep, "natural_or_restored", lambda f, m, g, **_: (g, {"natural": True}))
    monkeypatch.setattr(P, "detect", lambda img: {"found": False})
    monkeypatch.setattr(gpu, "available", lambda cap: True)
    monkeypatch.setattr(providers, "image_task", lambda kind, prompt, imgs_, local=None, **k: (local(), {"provider": "local", "model": "flux"}))
    monkeypatch.setattr(render.BROKER, "run_sync", lambda job, timeout=None: {"images": [{"png_b64": base64.b64encode(out).decode()}] * len(job.seeds)})
    faces = [0.60, 0.50]                     # the closer face is the heavier body: the other drawing is kept
    monkeypatch.setattr(P, "check_suggestion", lambda o, g, pid, **_: {"usable": True, "identity": {"same": True, "score": faces.pop(0)}})
    with TestClient(app, client=("127.0.0.1", 5000)) as c:
        r = c.post("/render/poses", data={"studio": "true", "seed": "29", "rules": '{"base_layer": "boxers"}'}, files={"person": ("p.png", out)}).json()
    assert len(r["poses"]) == 1 and r["poses"][0]["face_margin"] == 0.05 and r["poses"][0]["faces"] == [0.15, 0.05]
    assert not reads


def test_the_studio_face_comes_from_the_persons_best_photos_and_must_match_all_of_them(monkeypatch):
    # 2026-12-25: a studio face drawn from one dark night photo matched that photo (0.52) but not his other three
    # (0.24-0.38). His other photos (same account) give the close-ups and the face must match him in all of them.
    from istyles_ai import gpu, person_prep, physique, providers, render
    def png(shade):
        b = io.BytesIO(); Image.new("RGB", (64, 96), (shade, shade, shade)).save(b, "PNG"); return b.getvalue()
    me, other_me, stranger = png(10), png(20), png(30)
    monkeypatch.setattr(physique, "read", lambda img: {})
    monkeypatch.setattr(render, "STUDIO_DRAWS", 1)
    monkeypatch.setattr(person_prep, "frame", lambda img, mode: (img, {"hires": None}))
    monkeypatch.setattr(person_prep, "restage", lambda img: img)
    monkeypatch.setattr(person_prep, "natural_or_restored", lambda f, m, g, **_: (g, {"natural": True}))
    used = []
    monkeypatch.setattr(person_prep, "best_faces", lambda ims, k=2: used.append([i.getpixel((0, 0))[0] for i in ims]) or ims[:k])
    monkeypatch.setattr(person_prep, "face_reference", lambda meta, framed: Image.new("RGB", (64, 64), (10, 10, 10)))
    heads = []
    monkeypatch.setattr(physique, "head_words", lambda crops, who, head_covering=False: heads.append(len(crops)) or {"hair": "short dark curly hair"})
    monkeypatch.setattr(P, "detect", lambda img: {"found": False})
    shade = lambda im: im.getpixel((0, 0))[0]
    # the photo vs a candidate: his own other photo is him, the stranger is not; the drawing vs each anchor
    match = {(10, 20): 0.6, (10, 30): 0.2, (10, 40): 0.50, (20, 40): 0.30}
    monkeypatch.setattr(P, "same_person", lambda a, b: {"score": match[(shade(a), shade(b))], "same": match[(shade(a), shade(b))] >= 0.363})
    monkeypatch.setattr(gpu, "available", lambda cap: True)
    prompts_seen = []
    monkeypatch.setattr(providers, "image_task", lambda kind, prompt, imgs_, local=None, **k: (prompts_seen.append((prompt, len(imgs_))) or local(), {"provider": "local", "model": "flux"}))
    jobs = []
    monkeypatch.setattr(render.BROKER, "run_sync", lambda job, timeout=None: jobs.append(job) or {"images": [{"png_b64": base64.b64encode(png(40)).decode()}]})
    monkeypatch.setattr(P, "check_suggestion", lambda o, g, pid, **_: {"usable": True, "identity": {"same": True, "score": 0.50}})
    with TestClient(app, client=("127.0.0.1", 5000)) as c:
        r = c.post("/render/poses", data={"studio": "true", "seed": "41"},
                   files=[("person", ("p.png", me)), ("others", ("o1.png", other_me)), ("others", ("o2.png", stranger))]).json()
    assert used == [[20]]               # image 2 is the photo's own face; image 3 the best of his others, never the stranger's
    assert r["studio"]["other_photos"] == {"sent": 2, "same_person": 1} and r["studio"]["face_refs"] == 2
    assert "Images 2 and 3 are close-ups of this same person's face" in prompts_seen[0][0] and prompts_seen[0][1] == 3
    assert "own hair exactly as in their photos: short dark curly hair, not restyled" in prompts_seen[0][0]
    assert "may come from mirror selfies: ignore the phone" in prompts_seen[0][0] and "not a fashion model" in prompts_seen[0][0]
    assert len(jobs[0].images) == 3
    # 0.50 on the photo itself but 0.30 on his other photo: the mean 0.40 is below the bar, so it is not used
    assert r["poses"] == [] and "mean over their photos" in r["rejected"][0]["why"]
    # the mean passes (0.60 and 0.30: 0.45) but the face was pasted back at 0.60, below 0.75: the reason says so
    monkeypatch.setattr(person_prep, "natural_or_restored", lambda f, m, g, **_: (g, {"natural": False}))
    monkeypatch.setattr(P, "check_suggestion", lambda o, g, pid, **_: {"usable": True, "identity": {"same": True, "score": 0.60}})
    with TestClient(app, client=("127.0.0.1", 5000)) as c:
        r = c.post("/render/poses", data={"studio": "true", "seed": "47"},
                   files=[("person", ("p.png", me)), ("others", ("o1.png", other_me))]).json()
    assert r["poses"] == [] and r["rejected"][0]["why"] == "pasted face match 0.6 below 0.75 for a studio photo"
    assert r["rejected"][0]["tip"] == render.FACE_TIP


def test_only_front_on_faces_are_face_references(monkeypatch):
    # his mirror selfies (head turned, phone over the face) as close-ups made FLUX copy the selfie, phone and all
    from istyles_ai import person_prep
    big_turned, small_front, mid_front = (Image.new("RGB", (400, 600), (c, c, c)) for c in (10, 20, 30))
    boxes = {10: (100, 100, 150, 180), 20: (100, 100, 60, 70), 30: (100, 100, 90, 110)}
    monkeypatch.setattr(person_prep, "detect_face", lambda im: boxes[im.getpixel((0, 0))[0]])
    monkeypatch.setattr(P, "_chin_reading", lambda im: (0.5, im.getpixel((0, 0))[0] != 10))
    monkeypatch.setattr(person_prep, "blur_score", lambda im, f: 100.0)
    got = person_prep.best_faces([big_turned, small_front, mid_front], 2)
    assert [g.size for g in got] == [(209, 209), (133, 133)]          # the 90 px face first, the turned one never
    monkeypatch.setattr(P, "_chin_reading", lambda im: (0.5, False))
    assert person_prep.best_faces([big_turned, small_front], 2) == []


def test_the_studio_photo_is_drawn_once_and_a_face_that_does_not_match_asks_for_a_better_photo(monkeypatch):
    # 2026-12-25, the founder: "2 mins is alot ... it should take just 1 picture and if it doesn't have a close face
    # tell the user ... get a better photo in better lights"
    from istyles_ai import gpu, person_prep, physique, providers, render
    assert render.STUDIO_DRAWS == 1                                    # the default: one drawing per request
    app_ = app
    monkeypatch.setattr(physique, "read", lambda img: {})
    b = io.BytesIO(); Image.new("RGB", (64, 96), (10, 10, 10)).save(b, "PNG"); out = b.getvalue()
    monkeypatch.setattr(person_prep, "frame", lambda img, mode: (img, {"hires": None}))
    monkeypatch.setattr(person_prep, "restage", lambda img: img)
    monkeypatch.setattr(person_prep, "natural_or_restored", lambda f, m, g, **_: (g, {"natural": True}))
    monkeypatch.setattr(P, "detect", lambda img: {"found": False})
    monkeypatch.setattr(gpu, "available", lambda cap: True)
    monkeypatch.setattr(providers, "image_task", lambda kind, prompt, imgs_, local=None, **k: (local(), {"provider": "local", "model": "flux"}))
    jobs = []
    monkeypatch.setattr(render.BROKER, "run_sync", lambda job, timeout=None: jobs.append(job) or
                        {"images": [{"png_b64": base64.b64encode(out).decode()} for _ in job.seeds]})
    score = {"v": 0.30}
    monkeypatch.setattr(P, "check_suggestion", lambda o, g, pid, **_: {"usable": True, "identity": {"same": True, "score": score["v"]}})
    with TestClient(app_, client=("127.0.0.1", 5000)) as c:
        r = c.post("/render/poses", data={"studio": "true", "seed": "22"}, files={"person": ("p.png", out)}).json()
    assert [j.seeds for j in jobs] == [[22]]                           # one drawing, no second try
    assert r["poses"] == [] and "face match" in r["rejected"][0]["why"]
    assert r["rejected"][0]["tip"] == render.FACE_TIP and "good light" in r["rejected"][0]["tip"]
    same = {"v": False}                                                # so far off it reads as someone else: same tip
    monkeypatch.setattr(P, "check_suggestion", lambda o, g, pid, **_: {"usable": not (same["v"] is False), "identity": {"same": same["v"], "score": score["v"]}})
    score["v"] = 0.22
    with TestClient(app_, client=("127.0.0.1", 5000)) as c:
        r = c.post("/render/poses", data={"studio": "true", "seed": "25"}, files={"person": ("p.png", out)}).json()
    assert r["poses"] == [] and r["rejected"][0]["tip"] == render.FACE_TIP and "face match" in r["rejected"][0]["why"]
    same["v"] = True
    score["v"] = 0.60                                                  # a close face: kept, from the one drawing
    with TestClient(app_, client=("127.0.0.1", 5000)) as c:
        r = c.post("/render/poses", data={"studio": "true", "seed": "29"}, files={"person": ("p.png", out)}).json()
    assert jobs[-1].seeds == [29] and len(r["poses"]) == 1 and "draws" not in r["poses"][0]
    assert r["rejected"] == []
