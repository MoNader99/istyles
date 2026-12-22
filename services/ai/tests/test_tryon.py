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
