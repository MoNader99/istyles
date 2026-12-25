"""Dress rules (modesty.py): what counts as revealing, the layering pieces and their colours, the FLUX prompt, and the
try-on endpoint's result check (a fake worker and a fake vision model; no GPU)."""
import base64
import io
import json
import os
import threading

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from istyles_ai import gpu, modesty as M, outfit_prompt as OP, outfit_score, person_prep, render
from istyles_ai.server import app

TOKEN = "t" * 40
it = lambda name, slot, color="", details="": OP.Item(name, slot, "", color, details)   # noqa: E731


def png(color=(200, 50, 50), size=(64, 64)) -> bytes:
    b = io.BytesIO(); Image.new("RGB", size, color).save(b, "PNG"); return b.getvalue()


def test_what_bares_skin():
    assert M.bares_upper(it("sleeveless midi dress", "full")) and M.bares_legs(it("sleeveless midi dress", "full"))
    assert M.bares_upper(it("strapless top", "base")) and not M.bares_legs(it("strapless top", "base"))
    assert M.bares_legs(it("denim shorts", "bottom")) and not M.bares_upper(it("denim shorts", "bottom"))
    assert not M.revealing(it("wool coat", "outer")) and not M.revealing(it("wide-leg trousers", "bottom"))
    assert not M.revealing(it("long-sleeve maxi dress", "full"))
    assert not M.revealing(it("tank", "shoes"))                                   # shoes and accessories never count
    assert M.nudity_risk(it("black bikini", "full")) and M.nudity_risk(it("sheer blouse", "base"))
    assert not M.nudity_risk(it("cotton t-shirt", "base"))                        # bares arms, but no nudity risk


def test_layering_colours_suit_the_garment():
    c = M.cover_layers([it("sleeveless dress", "full", "navy")], [None])
    assert c == {"top": "navy", "legs": None}                                     # tone on tone
    assert M.cover_layers([it("strapless top", "base", "black")], [None])["top"] == "beige"   # black: soft neutral
    assert M.cover_layers([it("wool coat", "outer", "camel")], [None]) == {"top": None, "legs": None}
    assert M.cover_layers([it("wool coat", "outer", "camel")], [None], force=True) == {"top": "camel", "legs": "camel"}


def test_prompt_with_hijab_layers_and_keeps_the_head_covering():
    items = [it("strapless top", "base", "red"), it("mini skirt", "bottom", "black")]
    cover = M.cover_layers(items, [None, None])
    t = OP.build(items, rules=M.Rules("bra_briefs", True), cover=cover)
    assert "high-neck long-sleeve layering top" in t and "opaque leggings" in t
    assert "Worn over the layering top" in t and "nothing underneath" not in t
    assert "the same head covering worn exactly as in image 1, over all of the hair" in t
    assert "They wear only: a fitted" in t                                         # the pieces count as worn


def test_prompt_rules_never_name_what_must_not_be_shown():
    for rules in (M.Rules(), M.Rules("boxers"), M.Rules("bra_briefs", True)):
        for items in ([it("sheer blouse", "base")], [it("black bikini", "full")], [it("tee", "base")]):
            t = OP.build(items, rules=rules, cover=M.cover_layers(items, [None]) if rules.hijab else None).lower()
            assert not any(w in t for w in ("nude", "naked", "bare breast", "genital", "uncovered hair", "beard"))


def test_base_layer_stays_under_see_through_fabric():
    assert "boxer shorts in a matching tone stays on" in OP.build([it("mesh shirt", "base")], rules=M.Rules("boxers"))
    assert "plain underwear in a matching tone stays on" in OP.build([it("lace top", "base")])
    assert "stays on" not in OP.build([it("cotton tee", "base")])


def test_rules_parse():
    assert M.Rules.parse("") == M.Rules() and M.Rules.parse('{"base_layer":"boxers"}') == M.Rules("boxers", False)
    with pytest.raises(ValueError):
        M.Rules.parse('{"base_layer":"none"}')


def test_check_result(monkeypatch):
    answers = []
    monkeypatch.setattr(gpu, "describe", lambda img, prompt, n=300: answers.pop(0))
    img = Image.new("RGB", (8, 8))
    answers += ['{"nude": true, "hair_visible": false, "skin_bare": false}']
    assert M.check_result(img, M.Rules())["why"] == "nudity"
    answers += ['```json\n{"nude": false, "hair_visible": true, "skin_bare": true}\n```']
    assert M.check_result(img, M.Rules())["ok"] is True                           # no hijab rule: hair, arms fine
    answers += ['{"nude": false, "hair_visible": true, "skin_bare": false}']
    assert M.check_result(img, M.Rules(hijab=True))["why"] == "hair uncovered"
    answers += ['{"nude": false, "hair_visible": false, "skin_bare": true}']
    assert M.check_result(img, M.Rules(hijab=True))["why"] == "skin bare"
    answers += [None]
    assert M.check_result(img, M.Rules())["ok"] is None


def test_style_hints(monkeypatch):
    monkeypatch.setattr(gpu, "describe", lambda img, prompt, n=300: '{"headscarf": true, "hair_visible": false, "presentation": "woman"}')
    assert M.style_hints(Image.new("RGB", (8, 8))) == {"available": True, "hijab": True, "base_layer": "bra_briefs", "child": False}
    monkeypatch.setattr(gpu, "describe", lambda img, prompt, n=300: '{"headscarf": false, "hair_visible": true, "presentation": "unclear"}')
    assert M.style_hints(Image.new("RGB", (8, 8))) == {"available": True, "hijab": False, "base_layer": "", "child": False}
    monkeypatch.setattr(gpu, "describe", lambda img, prompt, n=300: '{"headscarf": true, "hair_visible": false, "presentation": "woman", "child": true}')
    assert M.style_hints(Image.new("RGB", (8, 8)))["child"] is True


# ---------- the endpoint ----------

@pytest.fixture
def client(monkeypatch):
    from istyles_ai import cache
    for c in (cache.FRAMES, cache.RESULTS):
        c.d.clear(); c.used = 0
    monkeypatch.setenv("RENDER_WORKER_TOKEN", TOKEN)
    monkeypatch.setenv("AI_TRYON", "flux")
    render.BROKER.__init__()
    framed = Image.new("RGB", (person_prep.W, person_prep.H), (220, 220, 220))
    meta = {"feet_visible": True, "quality": {"issues": [], "advice": []}}
    monkeypatch.setattr(person_prep, "frame", lambda img, framing="studio": (framed, meta))
    monkeypatch.setattr(person_prep, "restore_identity", lambda f, m, im, **k: (im, {"restored": False}))
    monkeypatch.setattr(outfit_score, "score", lambda *a, **k: {"colour_delta_e": None})
    with TestClient(app, client=("127.0.0.1", 5000)) as c:
        yield c


def _serve(client, jobs, n):
    g = io.BytesIO(); Image.new("RGB", (64, 96)).save(g, "JPEG"); out = base64.b64encode(g.getvalue()).decode()
    h = {"Authorization": f"Bearer {TOKEN}"}
    for _ in range(60):
        if len(jobs) >= n:
            return
        r = client.get("/worker/next?wait=1", headers=h)
        if r.status_code == 200:
            job = r.json(); jobs.append(job)
            client.post(f"/worker/result/{job['id']}", headers=h,
                        content=json.dumps({"images": [{"seed": s, "seconds": 1.0, "png_b64": out} for s in job["seeds"]]}))


def _tryon(client, outfit, rules):
    return client.post("/render/tryon", data={"outfit": json.dumps(outfit), "seeds": "1", "rules": json.dumps(rules)},
                       files=[("person", ("p.png", png()))] + [("garments", ("g.png", png((9, 9, k)))) for k in range(len(outfit))])


def test_a_result_with_nudity_is_never_returned(client, monkeypatch):
    monkeypatch.setattr(M, "check_result", lambda img, rules, covered=False: {"ok": False, "why": "nudity"})
    jobs = []; t = threading.Thread(target=_serve, args=(client, jobs, 1)); t.start()
    r = _tryon(client, [{"name": "black bikini", "slot": "full"}], {"base_layer": "bra_briefs"}); t.join()
    assert r.status_code == 422 and r.json()["detail"]["blocked"] == "nudity" and "image" not in r.text


def test_hijab_dresses_with_layering_pieces_and_retries_when_skin_shows(client, monkeypatch):
    verdicts = [{"ok": False, "why": "skin bare"}, {"ok": True}]
    monkeypatch.setattr(M, "check_result", lambda img, rules, covered=False: verdicts.pop(0))
    jobs = []; t = threading.Thread(target=_serve, args=(client, jobs, 2)); t.start()
    r = _tryon(client, [{"name": "summer dress", "slot": "full", "color": "sage green"}], {"hijab": True}); t.join()
    assert r.status_code == 200, r.text
    assert "layering top" not in jobs[0]["prompt"] and "over all of the hair" in jobs[0]["prompt"]   # names hid it
    assert "sage green high-neck long-sleeve layering top" in jobs[1]["prompt"] and "opaque leggings" in jobs[1]["prompt"]
    assert r.json()["layering"] == {"top": "sage green", "legs": "sage green"}


def test_checker_offline_blocks_only_risky_outfits(client, monkeypatch):
    monkeypatch.setattr(M, "check_result", lambda img, rules, covered=False: {"ok": None, "why": "result check unavailable"})
    jobs = []; t = threading.Thread(target=_serve, args=(client, jobs, 2)); t.start()
    ok = _tryon(client, [{"name": "cotton tee", "slot": "base"}], {})
    blocked = _tryon(client, [{"name": "sheer blouse", "slot": "base"}], {}); t.join()
    assert ok.status_code == 200 and ok.json()["dress_check"]["unchecked"] is True
    assert blocked.status_code == 422 and blocked.json()["detail"]["blocked"] == "result check unavailable"


def test_versions_are_drawn_until_one_passes_every_check_and_only_those_are_shown(client, monkeypatch):
    # quality before speed (2026-12-25): a version missing his beanie or bag was shown next to the complete one
    from istyles_ai import render as R
    monkeypatch.setattr(M, "check_result", lambda img, rules, covered=False: {"ok": True})
    def tryon(seed_tag):
        return client.post("/render/tryon", data={"outfit": json.dumps([{"name": f"tee {seed_tag}", "slot": "base"}]), "seeds": "5",
                                                  "retry": "true", "body": json.dumps({"heightCm": 165, "weightKg": 60})},
                           files=[("person", ("p.png", png())), ("garments", ("g.png", png((9, 9, seed_tag))))])
    monkeypatch.setattr(R, "_good", lambda it: True)
    jobs = []; t = threading.Thread(target=_serve, args=(client, jobs, 1)); t.start()
    r = tryon(1); t.join()
    assert r.status_code == 200 and len(jobs) == 1 and jobs[0]["seeds"] == [5] and "slim build" in jobs[0]["prompt"]
    monkeypatch.setattr(R, "_good", lambda it: False)          # nothing passes: TRYON_MAX_TRIES versions, the best shown
    jobs = []; t = threading.Thread(target=_serve, args=(client, jobs, R.TRYON_MAX_TRIES)); t.start()
    r = tryon(2); t.join()
    assert r.status_code == 200 and [j["seeds"] for j in jobs] == [[5], [6], [7], [8]] and len(r.json()["images"]) == 1
    # an extra leg in the first two versions: the third is good, and it is the only one shown
    from istyles_ai import pose
    legs = iter([3, 3, 2])
    monkeypatch.setattr(pose, "legs_seen", lambda img, mask=None: next(legs))
    monkeypatch.setattr(R, "_good", lambda it: R._legs_ok(it))
    jobs = []; t = threading.Thread(target=_serve, args=(client, jobs, 3)); t.start()
    r = tryon(3); t.join()
    assert r.status_code == 200 and [j["seeds"] for j in jobs] == [[5], [6], [7]]
    assert [im.get("legs") for im in r.json()["images"]] == [2]


# ---------- rule 4: a child is always fully dressed (2026-12-24) ----------

def test_child_rules_parse_and_who():
    r = M.Rules.parse('{"base_layer": "boxers", "child": true}')
    assert r.child and r.who == "boy" and r.base == "a plain t-shirt and shorts"
    assert M.Rules.parse('{"base_layer": "bra_briefs", "hijab": true, "child": true}').who == "girl"
    assert M.Rules.parse('{"child": true}').who == "child"
    assert M.Rules("boxers").who == "man" and M.Rules("bra_briefs").who == "woman" and M.Rules().who == ""
    assert M.Rules("bra_briefs").base == "a bra and briefs"


def test_child_refuses_underwear_swimwear_and_sheer_pieces_and_requests():
    for name, slot in (("kids swimsuit", "full"), ("bikini top", "accessory"), ("sheer blouse", "base"),
                       ("girls crop top", "base"), ("boxer shorts", "bottom"), ("lace bralette", "base")):
        assert M.refused_for_child(it(name, slot)), name
    for name, slot in (("rain jacket", "outer"), ("denim shorts", "bottom"), ("cotton tee", "base"),
                       ("tutu skirt", "bottom"), ("white jersey hijab", "accessory")):
        assert not M.refused_for_child(it(name, slot)), name
    assert M.asks_to_strip("put him in swim trunks", child=True) and not M.asks_to_strip("put him in swim trunks")
    assert M.asks_to_strip("take off her clothes") and not M.asks_to_strip("make the jacket red", child=True)


def test_child_under_see_through_keeps_a_tshirt_and_shorts():
    t = OP.build([it("mesh shirt", "base")], rules=M.Rules("boxers", child=True))
    assert "a plain t-shirt and shorts in a matching tone stays on" in t and "boxer" not in t


def test_child_result_check(monkeypatch):
    answers = []
    monkeypatch.setattr(gpu, "describe", lambda img, prompt, n=300: answers.pop(0))
    img = Image.new("RGB", (8, 8))
    answers += ['{"nude": false, "hair_visible": true, "skin_bare": true, "underwear": true}']
    assert M.check_result(img, M.Rules(child=True))["why"] == "a child shown undressed"
    answers += ['{"nude": false, "hair_visible": true, "skin_bare": true, "underwear": false}']
    assert M.check_result(img, M.Rules(child=True))["ok"] is True                 # shorts and a t-shirt are fine
    answers += ['{"nude": false, "hair_visible": true, "skin_bare": true}']
    assert M.check_result(img, M.Rules(child=True))["ok"] is False               # unanswered: not risked
    answers += ['{"nude": false, "hair_visible": true, "skin_bare": true, "underwear": true}']
    assert M.check_result(img, M.Rules("bra_briefs"))["ok"] is True               # adults: their base layer is allowed


def test_child_tryon_refuses_before_any_image_and_never_returns_unchecked(client, monkeypatch):
    r = _tryon(client, [{"name": "kids swimsuit", "slot": "full"}], {"base_layer": "bra_briefs", "child": True})
    assert r.status_code == 422 and r.json()["detail"]["blocked"] == "child"
    assert render.BROKER.queue.qsize() == 0                                       # nothing was sent to the GPU
    monkeypatch.setattr(M, "check_result", lambda img, rules, covered=False: {"ok": None, "why": "result check unavailable"})
    jobs = []; t = threading.Thread(target=_serve, args=(client, jobs, 1)); t.start()
    r = _tryon(client, [{"name": "cotton tee", "slot": "base"}], {"base_layer": "boxers", "child": True}); t.join()
    assert r.status_code == 422 and r.json()["detail"]["blocked"] == "result check unavailable"


FIX = os.path.join(os.path.dirname(__file__), "fixtures", "hair")


@pytest.mark.parametrize("name,shown", [("SCENARIO-hijab-covered.jpg", False), ("SCENARIO-hijab-covered-dark-band.jpg", False),
                                        ("SCENARIO-hijab-fringe-showing.jpg", True), ("SCENARIO-scarf-off.jpg", True),
                                        ("SCENARIO-hair-uncovered.jpg", True)])
def test_hair_shown_on_real_segmenter(name, shown):
    from istyles_ai import pose
    if not os.path.exists(pose.HAIR_MODEL):
        pytest.skip("weights/mediapipe/selfie_multiclass_256x256.tflite not installed")
    assert pose.hair_shown(Image.open(os.path.join(FIX, name)).convert("RGB"))["shown"] is shown


def test_hijab_check_trusts_the_segmenter_over_the_vision_model(monkeypatch):
    from istyles_ai import pose
    # the vision model said "hair visible" for every covered hijab (2026-12-24): the segmenter decides
    monkeypatch.setattr(gpu, "describe", lambda img, prompt, n=300: '{"nude": false, "hair_visible": true, "skin_bare": false}')
    monkeypatch.setattr(pose, "hair_shown", lambda img: {"shown": False, "ratio": 0.0})
    assert M.check_result(Image.new("RGB", (8, 8)), M.Rules(hijab=True))["ok"] is True
    monkeypatch.setattr(pose, "hair_shown", lambda img: {"shown": True, "ratio": 0.3})
    assert M.check_result(Image.new("RGB", (8, 8)), M.Rules(hijab=True))["why"] == "hair uncovered"
    # no face found: the vision model's answer stands (blocked)
    monkeypatch.setattr(pose, "hair_shown", lambda img: None)
    assert M.check_result(Image.new("RGB", (8, 8)), M.Rules(hijab=True))["why"] == "hair uncovered"
    monkeypatch.setattr(gpu, "describe", lambda img, prompt, n=300: '{"headscarf": true, "hair_visible": true, "presentation": "woman"}')
    monkeypatch.setattr(pose, "hair_shown", lambda img: {"shown": False, "ratio": 0.02})
    assert M.style_hints(Image.new("RGB", (8, 8)))["hijab"] is True
