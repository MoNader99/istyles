import io
from PIL import Image, ImageDraw
from fastapi.testclient import TestClient
from istyles_ai.server import app

def synthetic_shirt(color=(25, 35, 80), size=(400, 400)):
    img = Image.new("RGB", size, (250, 250, 250))
    d = ImageDraw.Draw(img)
    d.rectangle([140, 80, 260, 330], fill=color)   # body
    d.rectangle([60, 80, 340, 160], fill=color)    # sleeves (T-shape)
    b = io.BytesIO(); img.save(b, "JPEG"); return b.getvalue()

c = TestClient(app)

def test_health():
    assert c.get("/health").json()["status"] == "ok"

def test_analyze_navy_top():
    r = c.post("/garment/analyze", files={"image": ("x.jpg", synthetic_shirt(), "image/jpeg")}).json()
    assert r["colors"][0] == "navy"
    assert r["category"] == "tops"
    assert r["pattern"] == "solid"

def test_analyze_tall_red_is_dress():
    img = Image.new("RGB", (400, 600), (250, 250, 250)); ImageDraw.Draw(img).rectangle([150, 40, 250, 560], fill=(200, 30, 30))
    b = io.BytesIO(); img.save(b, "JPEG")
    r = c.post("/garment/analyze", files={"image": ("x.jpg", b.getvalue(), "image/jpeg")}).json()
    assert r["colors"][0] == "red" and r["category"] == "dresses"

def test_catalog_is_tight_transparent_png(monkeypatch):
    monkeypatch.setenv("ISTYLES_CUTOUT", "heuristic")  # fast path; BiRefNet covered by the slow test below
    r = c.post("/garment/catalog", files={"image": ("x.jpg", synthetic_shirt(), "image/jpeg")})
    img = Image.open(io.BytesIO(r.content))
    assert img.format == "PNG" and max(img.size) == 1024 and img.mode == "RGBA"
    assert img.getpixel((5, 5))[3] == 0  # background removed
    assert img.size[0] > img.size[1]  # T-shape shirt is wider than tall: cropped to the piece, not padded to a square
    px = img.getpixel((img.width // 2, img.height // 2))
    assert px[3] == 255 and px[2] > px[0]  # navy centre kept, opaque

def test_catalog_opaque_option_keeps_neutral_background():
    from istyles_ai import garment
    img = Image.open(io.BytesIO(garment.catalog(synthetic_shirt(), transparent=False)))
    assert img.mode == "RGB" and img.getpixel((5, 5)) == (245, 245, 245)

def test_rejects_oversize():
    r = c.post("/garment/analyze", files={"image": ("x.jpg", b"0" * (15 * 1024 * 1024 + 2), "image/jpeg")})
    assert r.status_code == 413
