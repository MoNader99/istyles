"""Runs one outfit on a set of (deliberately poor) person photos through the render API; writes a review sheet.
usage: bad_photos.py OUTFIT.json OUTDIR PHOTO..."""
import base64, io, json, os, sys, time
from PIL import Image, ImageDraw, ImageOps
sys.path.insert(0, os.path.dirname(__file__))
from tryon_client import post


def main():
    spec, out, photos = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3:]
    os.makedirs(out, exist_ok=True)
    items = [{k: it[k] for k in ("name", "slot", "wear", "color", "details") if k in it} for it in spec]
    cols = []
    for p in photos:
        name = os.path.splitext(os.path.basename(p))[0]
        t = time.time()
        try:
            r = post("/render/tryon", {"outfit": json.dumps(items), "seeds": os.environ.get("SEEDS", "1"),
                                       "garment_side": os.environ.get("GSIDE", "384"), "person_side": os.environ.get("PSIDE", "768")}, [("person", p)] + [("garments", it["file"]) for it in spec])
        except Exception as e:
            print(name, "FAILED", getattr(e, "read", lambda: b"")()[:300] or e, flush=True); continue
        best = r["images"][0]
        im = Image.open(io.BytesIO(base64.b64decode(best["png_b64"]))).convert("RGB")
        im.save(os.path.join(out, f"{name}.png"))
        print(name, f"{time.time() - t:.0f}s", im.size, "issues", r["photo_quality"]["issues"], "identity", best["identity"],
              "colour", best["check"]["colour_delta_e"], flush=True)
        src = ImageOps.exif_transpose(Image.open(p)).convert("RGB"); src.thumbnail((300, 600))
        col = Image.new("RGB", (620, 1060), "white")
        col.paste(src, (0, 30)); col.paste(im.resize((300, 450)), (310, 30))
        k = im.width / 832
        f = best["identity"]
        col.paste(im.crop((int(300 * k), int(30 * k), int(540 * k), int(270 * k))).resize((620, 620)), (0, 440))
        ImageDraw.Draw(col).text((4, 4), f"{name}: {', '.join(r['photo_quality']['issues']) or 'ok'}", fill="black")
        cols.append(col)
    sheet = Image.new("RGB", (630 * len(cols), 1060), "white")
    for i, c in enumerate(cols):
        sheet.paste(c, (630 * i, 0))
    sheet.save(os.path.join(out, "sheet.jpg"), quality=88)


if __name__ == "__main__":
    main()
