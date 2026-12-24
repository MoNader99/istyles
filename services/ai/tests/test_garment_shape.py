"""Garment shape labels (/garment/analyze "shape") and the full-size cutout (/garment/cutout)."""
import io
import json

import numpy as np
from PIL import Image, ImageDraw
from fastapi.testclient import TestClient

from istyles_ai import garment_ai as G
from istyles_ai.server import app

c = TestClient(app)


def answer(**kw) -> str:
    """A vision model's JSON answer: the old keys plus the shape keys given."""
    base = {"closure": "none", "hood": False, "name": "Test Piece", "category": "tops", "type": "t-shirt",
            "colors": ["navy"], "pattern": "solid", "material": "cotton", "details": "", "formality": "casual",
            "warmth": "light"}
    return json.dumps({**base, **kw})


def shape(**kw) -> dict:
    return G.parse(answer(**kw))["shape"]


def test_every_shape_key_is_always_there():
    s = shape()
    assert list(s) == ["sleeve", "length", "fit", "neckline", "legs", "silhouette", "rise"]
    assert set(s.values()) == {None}          # the model gave no shape words: all null, nothing guessed


def test_a_top_keeps_its_words_and_spellings_are_mapped():
    s = shape(sleeve="Long", length="hip-length", fit="regular", neckline="shirt collar")
    assert s == {"sleeve": "long", "length": "hip", "fit": "regular", "neckline": "collar", "legs": None,
                 "silhouette": None, "rise": None}
    assert shape(sleeve="3/4")["sleeve"] == "three-quarter"
    assert shape(neckline="V-neck")["neckline"] == "v"
    assert shape(neckline="turtleneck")["neckline"] == "turtle"
    assert shape(sleeve="sleeveless")["sleeve"] == "none"
    assert shape(sleeve="strapless")["sleeve"] == "none"


def test_unknown_words_are_null_never_the_closest_word():
    s = shape(sleeve="cap", length="maxi", fit="boxy", neckline="boat neck")
    assert s["sleeve"] is None and s["length"] is None and s["fit"] is None and s["neckline"] is None
    assert shape(neckline="none")["neckline"] is None        # "none" is a sleeve word only
    assert shape(sleeve=5)["sleeve"] is None


def test_keys_that_do_not_fit_the_piece_are_null_whatever_the_model_said():
    skirt = shape(category="bottoms", type="pleated skirt", name="Black Pleated Midi Skirt", sleeve="long",
                  neckline="crew", legs="wide", length="midi", silhouette="A line", rise="high-waisted")
    assert skirt == {"sleeve": None, "length": "midi", "fit": None, "neckline": None, "legs": None,
                     "silhouette": "a-line", "rise": "high"}
    trousers = shape(category="bottoms", type="wide leg trousers", sleeve="long", silhouette="full", legs="wide-leg",
                     rise="mid", length="floor")
    assert (trousers["sleeve"], trousers["silhouette"], trousers["legs"], trousers["rise"]) == (None, None, "wide", "mid")
    dress = shape(category="dresses", type="wrap dress", sleeve="short", neckline="v", silhouette="a-line", legs="wide",
                  rise="high")
    assert (dress["silhouette"], dress["legs"], dress["rise"]) == ("a-line", None, None)
    jacket = shape(category="outerwear", type="bomber jacket", length="waist", legs="straight", rise="mid")
    assert (jacket["length"], jacket["legs"], jacket["rise"]) == ("waist", None, None)


def test_shoes_bags_and_head_coverings_have_no_shape():
    for kw in ({"category": "shoes", "type": "sneakers"}, {"category": "bags", "type": "tote bag"},
               {"category": "modestwear", "type": "hijab"}, {"category": "accessories", "type": "infinity scarf"},
               {"category": "tops", "type": "dress shoes"}):
        assert set(shape(sleeve="long", length="hip", fit="regular", neckline="crew", **kw).values()) == {None}, kw


def test_overalls_have_straps_and_legs():
    s = shape(category="bottoms", type="denim overalls", sleeve="none", neckline="square", legs="straight", rise="high",
              silhouette="a-line", length="thigh")
    assert s == {"sleeve": "none", "length": "thigh", "fit": None, "neckline": "square", "legs": "straight",
                 "silhouette": None, "rise": "high"}
    assert G._kind({"type": "overall dress"}) == "dress"


def test_schema_asks_every_shape_key_and_allows_null():
    for k, words in G.SHAPE.items():
        assert k in G.SCHEMA["required"]
        assert G.SCHEMA["properties"][k] == {"anyOf": [{"type": "string", "enum": words}, {"type": "null"}]}
        assert f'"{k}":' in G.PROMPT


def test_analyze_returns_the_shape(monkeypatch):
    monkeypatch.setattr(G, "item_mask", lambda img: (np.full((img.height, img.width), 255, np.uint8), "test mask"))
    monkeypatch.setattr(G.providers, "json_task", lambda *a, **k: (
        answer(category="bottoms", type="cargo shorts", length="knee", fit="relaxed", legs="straight", rise="mid"),
        {"provider": "gemini", "model": "gemini-3.5-flash-lite"}))
    img = Image.new("RGB", (200, 260), (190, 170, 120))
    b = io.BytesIO(); img.save(b, "PNG")
    r = c.post("/garment/analyze", files={"image": ("x.png", b.getvalue(), "image/png")}).json()
    assert r["shape"] == {"sleeve": None, "length": "knee", "fit": "relaxed", "neckline": None, "legs": "straight",
                          "silhouette": None, "rise": "mid"}
    assert r["category"] == "bottoms" and r["confidence"] == 0.85          # the old fields are unchanged


def test_analyze_without_a_vision_model_returns_an_empty_shape(monkeypatch):
    monkeypatch.setattr(G, "item_mask", lambda img: (np.full((img.height, img.width), 255, np.uint8), "test mask"))
    monkeypatch.setattr(G.providers, "json_task", lambda *a, **k: (None, {}))
    b = io.BytesIO(); Image.new("RGB", (120, 120), (20, 30, 90)).save(b, "PNG")
    r = c.post("/garment/analyze", files={"image": ("x.png", b.getvalue(), "image/png")}).json()
    assert r["attributes"]["source"].startswith("local heuristics")
    assert r["shape"] == dict.fromkeys(G.SHAPE)


def _two_pieces_and_a_speck(w: int, h: int) -> np.ndarray:
    """Soft mask: a large piece, a second piece 40% of its size (the other shoe), a speck, all with soft edges."""
    m = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(m)
    d.rectangle([w // 10, h // 5, w // 2, 4 * h // 5], fill=255)
    d.rectangle([6 * w // 10, h // 3, 8 * w // 10, 2 * h // 3], fill=255)
    d.rectangle([w - 8, 2, w - 4, 6], fill=255)
    return np.asarray(m.resize((w // 4, h // 4), Image.BILINEAR).resize((w, h), Image.BILINEAR))


def test_cutout_is_full_size_rgba_with_the_soft_mask(monkeypatch):
    seen = {}

    def fake_mask(img):
        seen["size"] = img.size
        return _two_pieces_and_a_speck(*img.size), "birefnet (test)"
    monkeypatch.setattr(G, "item_mask", fake_mask)
    photo = Image.effect_noise((3000, 2200), 40).convert("RGB")      # larger than the 2048 working size
    b = io.BytesIO(); photo.save(b, "JPEG", quality=95)
    r = c.post("/garment/cutout", files={"image": ("x.jpg", b.getvalue(), "image/jpeg")})
    assert r.status_code == 200 and r.headers["content-type"] == "image/png"
    assert r.headers["x-cutout-source"] == "birefnet (test)"
    out = Image.open(io.BytesIO(r.content))
    assert out.mode == "RGBA" and out.size == (3000, 2200)          # not cropped, not resized
    assert seen["size"] == (2048, 1502)                              # mask made at the shared working size
    a = np.asarray(out.getchannel("A"))
    assert a[1100, 900] == 255 and a[1100, 2100] == 255              # both pieces kept
    assert a[4, 2994] == 0 and a[10, 10] == 0                        # speck and background dropped
    edge = a[1100, 280:320]
    assert 0 < edge.min() < 255 or len(set(edge.tolist())) > 2       # soft edge, not a hard cut
    sent = Image.open(io.BytesIO(b.getvalue())).convert("RGB")
    assert np.abs(np.asarray(out.convert("RGB"), np.int16)[1100, 900] - np.asarray(sent, np.int16)[1100, 900]).max() == 0


def test_cutout_with_nothing_found_is_422(monkeypatch):
    monkeypatch.setattr(G, "item_mask", lambda img: (np.zeros((img.height, img.width), np.uint8), "birefnet (test)"))
    b = io.BytesIO(); Image.new("RGB", (300, 300), (240, 240, 240)).save(b, "PNG")
    r = c.post("/garment/cutout", files={"image": ("x.png", b.getvalue(), "image/png")})
    assert r.status_code == 422


def test_cutout_rejects_a_file_that_is_not_an_image():
    r = c.post("/garment/cutout", files={"image": ("x.png", b"not an image", "image/png")})
    assert r.status_code == 400


def test_cutout_on_the_real_segmenter_of_this_mac():
    """No PC in tests: BiRefNet on this Mac answers, and says so."""
    img = Image.new("RGB", (520, 640), (236, 233, 228))
    d = ImageDraw.Draw(img)
    d.rectangle([200, 120, 320, 520], fill=(25, 35, 80))
    d.rectangle([110, 120, 410, 230], fill=(25, 35, 80))
    b = io.BytesIO(); img.save(b, "PNG")
    r = c.post("/garment/cutout", files={"image": ("x.png", b.getvalue(), "image/png")})
    assert r.status_code == 200 and r.headers["x-cutout-source"] == "birefnet (Mac)"
    out = Image.open(io.BytesIO(r.content))
    assert out.mode == "RGBA" and out.size == (520, 640)
    a = np.asarray(out.getchannel("A"))
    assert a[350, 260] > 200 and a[10, 10] < 30 and a[600, 500] < 30


def test_a_looping_answer_keeps_every_finished_key():
    """Qwen3-VL-2B once looped in the free-text key ("no pocket, no pocket, ...") until the token limit: the JSON
    never closed and the item fell back to the rough heuristics. Now the finished keys are kept."""
    text = ('```json\n{"closure": "buttons", "hood": false, "name": "Denim Dungarees", "category": "bottoms", '
            '"type": "dungarees", "colors": ["light blue"], "pattern": "solid", "material": "denim", '
            '"formality": "casual", "warmth": "medium", "sleeve": "none", "length": "thigh", "fit": "relaxed", '
            '"neckline": null, "legs": "straight", "silhouette": null, "rise": "high", '
            '"details": "chest pocket, no pocket, no pocket, no pocket, no pocket, no')
    d = G.parse(text)
    assert d["name"] == "Denim Dungarees" and d["category"] == "bottoms" and d["material"] == "denim"
    assert "details" not in d                                  # the unfinished key is left out, not cut short
    assert d["shape"] == {"sleeve": "none", "length": "thigh", "fit": "relaxed", "neckline": None, "legs": "straight",
                          "silhouette": None, "rise": "high"}


def test_a_cut_off_answer_without_name_and_category_is_unreadable():
    assert G.parse('{"closure": "buttons", "hood": false, "name": "Blue Shirt", "categ') is None
    assert G.parse("no json here") is None


def test_details_is_the_last_key_asked():
    assert G.SCHEMA["required"][-1] == "details" and list(G.SCHEMA["properties"])[-1] == "details"
    assert G.PROMPT.rstrip().endswith('length, fit.') and G.PROMPT.index('"rise":') < G.PROMPT.index('"details":')


def test_the_local_model_length_is_unknown_the_others_kept(monkeypatch):
    item = Image.new("RGB", (64, 64), (255, 255, 255))
    for provider, length in (("local", None), ("gemini", "hip")):
        monkeypatch.setattr(G.providers, "json_task", lambda *a, p=provider, **k: (
            answer(sleeve="short", length="floor" if p == "local" else "hip", neckline="crew"),
            {"provider": p, "model": "gemini-3.5-flash-lite" if p == "gemini" else "local"}))
        d, _ = G.describe_item(item)
        assert d["shape"]["length"] == length and d["shape"]["sleeve"] == "short", provider


def test_garment_names_with_accessory_or_dress_words_keep_their_kind():
    assert G._kind({"type": "blouse", "name": "Cap Sleeve Blouse", "category": "tops"}) == "top"
    assert G._kind({"type": "tie-front blouse", "category": "tops"}) == "top"
    assert G._kind({"type": "dress trousers", "category": "bottoms"}) == "bottom"
    assert G._kind({"type": "dress shirt", "category": "tops"}) == "top"
    assert G._kind({"type": "shirt dress", "category": "dresses"}) == "dress"
    assert G._kind({"type": "cap", "category": "accessories"}) == "none"
    s = shape(category="bottoms", type="dress trousers", legs="straight", rise="mid", length="ankle")
    assert (s["legs"], s["rise"], s["length"]) == ("straight", "mid", "ankle")
