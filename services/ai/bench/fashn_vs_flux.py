"""Side-by-side evaluation: the app's try-on (FLUX.2-klein + face restore) vs FASHN VTON 1.5 (evaluation only).

Same person photo, same garments (tops/bottoms only: FASHN has no shoes or accessories). Runs one engine at a time on
the PC. Writes each result plus a labelled sheet to OUT. Usage (AI service running on 127.0.0.1:8100):
    .venv/bin/python bench/fashn_vs_flux.py <dir with person.bin and garment .bin files> <out dir>
"""
from __future__ import annotations
import base64
import json
import os
import subprocess
import sys
import time

from PIL import Image, ImageDraw, ImageFont

SRC, OUT = sys.argv[1], sys.argv[2]
# FASHN speed settings, e.g. FASHN_ACCEL="cfg_steps=6,cache=2,compile=true,sage=true"
ACCEL = dict(kv.split("=") for kv in os.environ.get("FASHN_ACCEL", "").split(",") if "=" in kv)
SKIP_APP = os.environ.get("SKIP_APP") == "1"
PERSON = os.environ.get("PERSON", os.path.join(SRC, "..", "zesty", "person.bin"))

# (title, [(file, app slot, fashn category, wear)]) - inner layers first: FASHN applies them in this order
OUTFITS = [
    ("Everyday look", [("Everyday_look__0_tops__Basic-Slim-Fit-TShirt-01.bin", "base", "tops", ""),
                       ("Everyday_look__3_outerwear__Flocked-Cropped-Fit-Jacket.bin", "outer", "tops", "open"),
                       ("Everyday_look__1_bottoms__Comfort-Textured-Chino-Trousers.bin", "bottom", "bottoms", "")]),
    ("Tee + bomber + pinstripe jeans", [("item__tops__Heavyweight-Basic-TShirt-03.bin", "base", "tops", ""),
                                        ("item__outerwear__Bomber-Jacket-With-Faux-Fur-Interior.bin", "outer", "tops", "open"),
                                        ("item__bottoms__Flocked-Pinstripe-Baggy-Fit-Jeans.bin", "bottom", "bottoms", "")]),
    ("Knit polo + faded jeans", [("item__tops__Wool-Blend-Knit-Regular-Fit-Polo.bin", "base", "tops", ""),
                                 ("item__bottoms__Loose-Fit-Flocked-Faded-Jeans.bin", "bottom", "bottoms", "")]),
]


def name(f: str) -> str:
    return f.rsplit("__", 1)[-1].removesuffix(".bin").replace("-", " ")


def post(path: str, fields: list[tuple[str, str]], timeout: int = 320) -> dict:
    args = ["curl", "-s", "-m", str(timeout), f"http://127.0.0.1:8100{path}"]
    for k, v in fields:
        args += ["-F", f"{k}={v}"] if v.startswith("@") else ["--form-string", f"{k}={v}"]
    t = time.time()
    out = subprocess.run(args, capture_output=True, text=True).stdout
    d = json.loads(out)
    d["_wall_s"] = round(time.time() - t, 1)
    return d


def run_app(items) -> tuple[Image.Image | None, str]:
    spec = [{"name": name(f), "slot": slot, **({"wear": wear} if wear else {})} for f, slot, _, wear in items]
    d = post("/render/tryon", [("person", f"@{PERSON}"), *[("garments", f"@{os.path.join(SRC, f)}") for f, *_ in items],
                               ("outfit", json.dumps(spec)), ("seeds", "1")])
    if "images" not in d:
        return None, f"failed: {d.get('detail')}"
    im = d["images"][0]
    return _img(im["image_b64"]), f"{d['_wall_s']} s total, face restored: {im.get('identity', {}).get('restored')}"


def run_fashn(items, steps: int = 30) -> tuple[Image.Image | None, str]:
    for attempt in range(3):
        d = post("/eval/fashn", [("person", f"@{PERSON}"), *[("garments", f"@{os.path.join(SRC, f)}") for f, *_ in items],
                                 ("categories", ",".join(c for _, _, c, _ in items)), ("steps", str(steps)),
                                 *[(k, v) for k, v in ACCEL.items()]])
        if "image_b64" in d:
            s = d["stats"]
            return _img(d["image_b64"]), (f"{steps} steps {ACCEL}: {d['_wall_s']} s total (model load {s['load_s']} s, passes "
                                          f"{' + '.join(str(p['seconds']) for p in s['passes'])} s), peak {s['peak_vram_gb']} GB, "
                                          f"{s['size'][0]}x{s['size'][1]}")
        time.sleep(5)
    return None, f"failed: {d.get('detail')}"


def _img(b64: str) -> Image.Image:
    import io
    return Image.open(io.BytesIO(base64.b64decode(b64))).convert("RGB")


def sheet(rows, path):
    H, pad, head = 720, 16, 64
    font = lambda n: ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial.ttf", n)
    W = int(H * 2 / 3)
    img = Image.new("RGB", (pad + 3 * (W + pad), pad + len(rows) * (H + head + 70 + pad)), (246, 243, 239))
    d = ImageDraw.Draw(img)
    y = pad
    for title, person, (a, at), (f, ft), (g, gt) in rows:
        d.text((pad, y), title, fill=(20, 20, 20), font=font(26))
        for k, (im, cap, note) in enumerate([(person, "Your photo", ""), (a, "Current app (FLUX.2-klein + face restore)", at),
                                             (f, "FASHN 1.5, 20 steps (evaluation only)", ft),
                                             (g, "", gt)][:3]):
            x = pad + k * (W + pad)
            d.text((x, y + 34), cap, fill=(60, 60, 60), font=font(17))
            if im is not None:
                t = im.copy(); t.thumbnail((W, H), Image.LANCZOS)
                img.paste(t, (x + (W - t.width) // 2, y + head))
            for n, line in enumerate([note[i:i + 62] for i in range(0, len(note), 62)][:3]):
                d.text((x, y + head + H + 6 + n * 20), line, fill=(90, 90, 90), font=font(15))
        y += H + head + 70 + pad
    img.save(path, quality=90)


def main():
    os.makedirs(OUT, exist_ok=True)
    person = Image.open(PERSON).convert("RGB")
    rows, log = [], []
    # one model on the GPU at a time: every app render first, then every FASHN render (model stays loaded)
    apps = [(None, "not run") if SKIP_APP else run_app(items) for _, items in OUTFITS]
    f30 = [run_fashn(items, 20) for _, items in OUTFITS]   # 20 steps: the fastest setting that drew the right garment
    f20 = [(None, '') for _ in OUTFITS]
    for (title, items), a, f, g in zip(OUTFITS, apps, f30, f20):
        for tag, (im, _) in (("app", a), ("fashn30", f), ("fashn20", g)):
            if im is not None:
                im.save(os.path.join(OUT, f"{title.replace(' ', '_').replace('+', '')}_{tag}.jpg"), quality=92)
        rows.append((title, person, a, f, g))
        log.append({"outfit": title, "pieces": [name(x[0]) for x in items], "app": a[1], "fashn_30": f[1], "fashn_20": g[1]})
        print(json.dumps(log[-1]), flush=True)
    sheet(rows, os.path.join(OUT, "side_by_side.jpg"))
    json.dump(log, open(os.path.join(OUT, "results.json"), "w"), indent=1)


if __name__ == "__main__":
    main()
