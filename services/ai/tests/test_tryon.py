import io, os
import pytest
from PIL import Image
from fastapi.testclient import TestClient
from istyles_ai import server, tryon, models

c = TestClient(server.app)


def jpeg(color=(120, 90, 60), size=(64, 96)):
    b = io.BytesIO(); Image.new("RGB", size, color).save(b, "JPEG"); return b.getvalue()


def files(person=None, garment=None):
    return {"person": ("p.jpg", person or jpeg(), "image/jpeg"), "garment_image": ("g.jpg", garment or jpeg(), "image/jpeg")}


@pytest.mark.parametrize("cat", ["", "shoes", "activewear", "modestwear", "sleepwear", "bags"])
def test_unsupported_or_ambiguous_category_rejected_not_guessed(cat):
    assert c.post("/tryon", files=files(), data={"category": cat}).status_code == 422


def test_invalid_image_is_400():
    assert c.post("/tryon", files=files(person=b"not an image"), data={"category": "tops"}).status_code == 400


def test_missing_weights_is_503(monkeypatch):
    monkeypatch.setattr(tryon, "WEIGHTS", "/nonexistent")
    assert c.post("/tryon", files=files(), data={"category": "tops"}).status_code == 503


def test_plumbing_with_stubbed_model(monkeypatch, tmp_path):
    (tmp_path / "model.safetensors").write_bytes(b"x")
    monkeypatch.setattr(tryon, "WEIGHTS", str(tmp_path))
    calls = []
    monkeypatch.setattr(tryon, "build", lambda **k: "PIPE")
    def fake_run(pipe, p, g, cat):
        calls.append((pipe, p.size, g.size, cat)); return [Image.new("RGB", (576, 864), (1, 2, 3))]
    monkeypatch.setattr(tryon, "run", fake_run)
    models.unload_locked()
    r = c.post("/tryon", files=files(), data={"category": "dresses"})
    models.unload_locked()
    assert r.status_code == 200 and r.headers["content-type"] == "image/png"
    assert Image.open(io.BytesIO(r.content)).size == (576, 864)
    assert calls == [("PIPE", (64, 96), (64, 96), "dresses")]


def test_parser_stub_never_loads_noncommercial_parser():
    tryon._install_parser_stub()
    import fashn_human_parser as hp
    with pytest.raises(RuntimeError):
        hp.FashnHumanParser()
    assert tryon.CATEGORY == {"tops": "tops", "outerwear": "tops", "bottoms": "bottoms", "dresses": "one-pieces"}


@pytest.mark.skipif(os.environ.get("RUN_HEAVY") != "1", reason="heavy: real model, ~1 min on M5 GPU; run with RUN_HEAVY=1")
def test_real_model_end_to_end():
    ex = os.path.join(os.path.dirname(__file__), "..", "vendor", "fashn-vton-1.5", "examples", "data")
    def read(n):
        b = io.BytesIO(); Image.open(os.path.join(ex, n)).convert("RGB").save(b, "JPEG"); return b.getvalue()
    r = c.post("/tryon", files=files(read("model.webp"), read("garment.webp")), data={"category": "tops"})
    assert r.status_code == 200, r.text
    assert Image.open(io.BytesIO(r.content)).size == (576, 864)
    assert "Apache-2.0" in r.headers["x-model"]


def _items(*specs):
    from istyles_ai import outfit_prompt as O
    return [O.Item.parse(s) for s in specs]


def test_a_dress_is_the_inner_layer_under_a_cardigan():
    from istyles_ai import modesty, outfit_prompt as O
    p = O.build(_items({"name": "green maxi dress", "slot": "full"}, {"name": "oatmeal cardigan", "slot": "mid", "wear": "open"}),
                rules=modesty.Rules("bra_briefs"))
    assert "Innermost layer" not in p                       # the cardigan was called the innermost layer (2026-12-24)
    assert p.index("Full outfit piece") < p.index("Worn on top of the green maxi dress")


def test_a_new_hijab_replaces_the_head_covering():
    from istyles_ai import modesty, outfit_prompt as O
    items = _items({"name": "green maxi dress", "slot": "full"}, {"name": "rose chiffon hijab", "slot": "accessory"})
    p = O.build(items, rules=modesty.Rules("bra_briefs", True))
    assert "the same head covering worn exactly as in image 1" not in p
    assert "On the head, in place of any head covering from image 1: the rose chiffon hijab" in p
    only = O.build(_items({"name": "rose chiffon hijab", "slot": "accessory"}), rules=modesty.Rules("bra_briefs", True))
    assert "the same head covering worn exactly as in image 1" not in only and "in place of any head covering" in only
    # a plain scarf is not assumed to go on the head
    p2 = O.build(_items({"name": "green maxi dress", "slot": "full"}, {"name": "wool scarf", "slot": "accessory"}),
                 rules=modesty.Rules("bra_briefs", True))
    assert "the same head covering worn exactly as in image 1" in p2 and "Accessory: the wool scarf" in p2


def test_a_child_wears_a_tshirt_under_an_overall_dress():
    from istyles_ai import modesty, outfit_prompt as O
    child = O.build(_items({"name": "denim overall dress", "slot": "full"}), rules=modesty.Rules("", False, True))
    assert "Innermost layer: a plain white short-sleeve cotton t-shirt" in child
    assert "Full outfit piece, worn over the plain white short-sleeve cotton t-shirt" in child
    # their own top chosen: no extra t-shirt; an adult's piece is shown as designed (rule 1)
    assert "cotton t-shirt" not in O.build(_items({"name": "striped tee", "slot": "base"}, {"name": "denim overall dress", "slot": "full"}),
                                           rules=modesty.Rules("", False, True))
    assert "cotton t-shirt" not in O.build(_items({"name": "denim overall dress", "slot": "full"}), rules=modesty.Rules("bra_briefs"))
    assert "cotton t-shirt" not in O.build(_items({"name": "lilac sundress", "slot": "full"}), rules=modesty.Rules("", False, True))


def test_accessories_you_can_see_are_checked_and_jewellery_is_not():
    # 2026-12-25: a try-on without the beanie or the crossbody bag he picked counted as complete
    from istyles_ai import outfit_check
    from istyles_ai.outfit_prompt import Item
    for name in ("Ribbed beanie", "Leather crossbody bag", "Wool scarf", "Leather belt", "Aviator sunglasses",
                 "Canvas tote", "Baseball cap", "Watch cap", "Chain shoulder bag", "Silk tie"):
        assert outfit_check.checked(Item(name, "accessory")), name
    for name in ("Gold ring", "Pearl earrings", "Silver necklace", "Steel watch", "Perfume", "Cufflinks", "Brooch"):
        assert not outfit_check.checked(Item(name, "accessory")), name
    assert outfit_check.checked(Item("Denim jacket", "outer")) and outfit_check.checked(Item("Sneakers", "shoes"))
    seen = []
    import istyles_ai.gpu as gpu
    orig = gpu.describe
    gpu.describe = lambda img, prompt, n: seen.append(prompt) or '{"items": [true, false], "chest_uncovered": false}'
    try:
        r = outfit_check.check(Image.new("RGB", (8, 8)), [Item("Tee", "base"), Item("Beanie", "accessory"), Item("Gold ring", "accessory")])
    finally:
        gpu.describe = orig
    assert r == {"present": 1, "of": 2, "missing": ["Beanie"], "chest_uncovered": False}
    assert seen[0].endswith("1. Tee\n2. Beanie")
