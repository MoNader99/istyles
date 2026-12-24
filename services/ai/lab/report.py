"""The lab report: one local HTML page (never uploaded) with every step from the starting photo to the result, and the
measured scores before/after. Run: PYTHONPATH=. .venv/bin/python -m lab.report <before_run> <after_run> [tryon_run] [product_before] [product_after]"""
from __future__ import annotations

import html
import json
import os
import sys

from PIL import Image

from . import lab
from .compare import summary
from .exp_studio import WHO

GROUPS = [("Men", "M"), ("Women", "W"), ("Hijabi women", "H"), ("Boys", "B"), ("Girls", "G"), ("Hijabi girls", "K")]
LABELS = {"identity": "face match (SFace)", "hip_frac": "hip height / height", "legs_torso": "legs / torso",
          "heads": "height in face-heights", "sharp": "face detail", "face_px": "face size px"}


STEPS = """<h2>What happens to a photo now (steps)</h2><ol>
<li><b>Starting photo</b> (any phone photo, even a mirror selfie in a room).</li>
<li><b>Body build read</b> from the photo by the local vision model ("overweight: yes/no" — 6 of 6 heavy people found, no false
alarms) and from the profile measurements when the user saved them. Women, men, boys and girls each get their own wording.</li>
<li><b>Camera distortion undone</b>: phone photos shorten the legs; the legs are stretched back (not for heavy bodies, where it slimmed them).</li>
<li><b>Cut out and placed on the studio stage</b>, plus a sharp <b>close-up of the face</b> as a second reference.</li>
<li><b>Studio photo drawn at 1024×1536</b> on the home PC (~31 s): plain fitted clothes, catalogue pose (women and men differ),
the person's own build. Checked: same face (SFace), two legs, a natural pose. A paid picture that fails the check is redrawn on the PC.</li>
<li><b>Item photos</b>: each phone photo of a garment becomes a clean flat product photo (~13 s). The ghost-mannequin style was
tried and dropped: it added tops to skirts and trousers.</li>
<li><b>Try-on</b> from the studio photo + product photos (~18 s): layered inside out, dress rules applied (boxers / bra and
briefs never removed, hijab never off, a child always fully dressed), then checked (every piece present, the face, a third leg,
hair under a hijab by segmentation).</li></ol>"""


def EXTRA(d: str, S) -> str:
    """Hijab check evidence and the paid check."""
    out = ["<h2>Hijab check: hair under the scarf</h2><p class=note>The local vision model said “hair visible” for every "
           "covered hijab, so every hijabi try-on was blocked. Now a segmentation model (MediaPipe, Apache-2.0, on the Mac) "
           "measures hair against the face: covered 0–0.05, any hair showing 0.17 and up (41 of 41 right). Red = hair, blue = clothes.</p><div class=row>"]
    for f in ("nohair-a-H1A-0.png.jpg", "nohair-H4A.png.jpg", "hair-pos-fringe-H2B.png.jpg", "hair-pos-off-H1A.png.jpg", "hair-W1A.png.jpg"):
        out.append(cell(S("hair_eval", "masks", f), ("covered" if f.startswith("nohair") else "hair showing"), d))
    out.append("</div><h2>Paid model check (Nano Banana, fictional people)</h2><p class=note>The app's own prompts on the paid "
               "model: item photos faithful; a heavy man's studio photo kept his build (face 0.82). Two studio photos drifted "
               "in the face (0.50–0.65 &lt; 0.75), so they were redrawn on the PC (below). Total $0.24 of the $18 cap.</p><div class=row>")
    for f, cap in (("studio-M5A.png", "paid studio photo (face 0.82)"), ("item-women-skirt.png", "paid product photo"),
                   ("item-hijab-trousers.png", "paid product photo"), ("studio-W1A-fallback.png", "paid face drifted → PC redraw (0.49)"),
                   ("studio-H1A-fallback.png", "paid face drifted → PC redraw (0.62)")):
        p = S("paid", f)
        if os.path.exists(p) and Image.open(p).mode == "RGBA":
            flat = p.rsplit(".", 1)[0] + "-white.png"
            if not os.path.exists(flat):
                im = Image.open(p); bg = Image.new("RGB", im.size, (255, 255, 255)); bg.paste(im, mask=im.split()[-1]); bg.save(flat)
            p = flat
        out.append(cell(p, cap, d))
    out.append("</div><h2>Kept as they are, on purpose</h2><ul class=note>"
               "<li>Try-on stays at 768×1152 (~18 s): at 1024 it took ~40 s and the faces were not closer.</li>"
               "<li>Item photos stay flat (no mannequin).</li>"
               "<li>Models: FLUX.2 klein 4B, Qwen3-VL-2B, BiRefNet, MediaPipe, YuNet, SFace — all allow commercial use.</li></ul>")
    return "".join(out)


def thumb(src: str, dst_dir: str, h: int = 520) -> str:
    """A small JPEG copy next to the report (relative link)."""
    name = src.replace(lab.ROOT + os.sep, "").replace(os.sep, "__").rsplit(".", 1)[0] + ".jpg"
    dst = os.path.join(dst_dir, "img", name)
    if not os.path.exists(dst):
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        im = Image.open(src).convert("RGB")
        im.thumbnail((h * 2, h), Image.LANCZOS)
        im.save(dst, quality=86)
        os.chmod(dst, 0o600)
    return "img/" + name


def cell(path: str | None, cap: str, d: str) -> str:
    if not path or not os.path.exists(path):
        return f'<figure class="none"><div>—</div><figcaption>{html.escape(cap)}</figcaption></figure>'
    return f'<figure><img src="{thumb(path, d)}"><figcaption>{html.escape(cap)}</figcaption></figure>'


def build(before: str, after: str, tryon: str | None, prod_before: str | None, prod_after: str | None) -> str:
    d = lab.out_dir("report")
    S = lambda *p: os.path.join(lab.ROOT, *p)   # noqa: E731
    rows_b = json.load(open(S("studio", before, "scores.json")))["rows"]
    rows_a = json.load(open(S("studio", after, "scores.json")))["rows"]
    out = ["<!doctype html><meta charset=utf-8><title>I Styles image lab report</title><style>",
           "body{font:15px/1.45 -apple-system,Helvetica,sans-serif;margin:24px;color:#222;background:#faf8f5}",
           "h1{font-size:26px}h2{margin-top:36px;border-bottom:1px solid #ddd;padding-bottom:4px}",
           ".row{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-start;margin:10px 0 22px}",
           "figure{margin:0;text-align:center}figure img{height:300px;border-radius:6px;background:#fff}",
           "figure.none div{height:300px;width:120px;display:flex;align-items:center;justify-content:center;color:#aaa}",
           "figcaption{font-size:12px;color:#555;max-width:220px}.arrow{align-self:center;font-size:22px;color:#999}",
           "table{border-collapse:collapse;margin:8px 0}td,th{border:1px solid #ddd;padding:4px 8px;font-size:13px}",
           ".note{color:#666;font-size:13px}</style>",
           "<h1>I Styles image lab: studio photo, product photo, try-on</h1>",
           "<p class=note>All people and garments here are fictional (made by the local model for testing). Everything ran on "
           "the home PC (FLUX.2 klein 4B, Apache-2.0), except the small paid check at the end (5 + 2 images, $0.24).</p>"]
    out.append(STEPS)
    if os.path.exists(S("report", "builds.jpg")):
        out.append("<h2>Each person keeps their own build</h2><p class=note>Rows: starting photo, then the studio photo. "
                   "The body is no longer one fixed shape: heavy stays heavy, slim stays slim (build rank kept: 0.79 for "
                   "adults, was 0.64).</p>" + f'<img src="builds.jpg" style="max-width:100%">')
    # scores
    sb, sa = summary(before), summary(after)
    out.append("<h2>Measured, before → after</h2><table><tr><th></th>" +
               "".join(f"<th>{LABELS.get(k, k)}</th>" for k in LABELS) + "</tr>")
    for grp in ("adults", "kids"):
        for tag, s in ((f"{grp}: before ({before})", sb), (f"{grp}: after ({after})", sa)):
            out.append(f"<tr><td>{html.escape(tag)}</td>" + "".join(
                f"<td>{s[grp].get(k, ('', ''))[0]}</td>" for k in LABELS) + "</tr>")
    out.append("</table><p class=note>median per group. Natural adult: hip height ≈ 0.52 of height, legs/torso ≈ 1.55–1.7.</p>")
    for title, letter in GROUPS:
        out.append(f"<h2>{title}</h2>")
        for sid in sorted(k for k in rows_a if k.startswith(letter)):
            a, b = rows_a[sid], rows_b.get(sid, {})
            st = S("studio", after, "steps")
            cells = [cell(S("subjects", f"SCENARIO-{sid}.png"), "1. starting photo (phone)", d)]
            fixed = os.path.join(st, f"{sid}_1fixed.jpg")
            if os.path.exists(fixed):
                cells.append(cell(fixed, f"2. camera distortion undone (legs ×{(a.get('fix') or {}).get('stretched')})", d))
            cells.append(cell(os.path.join(st, f"{sid}_2ref.jpg"), "3. cut out, placed on the studio stage", d))
            cells.append(cell(os.path.join(st, f"{sid}_3face.jpg"), "4. face close-up (2nd reference)", d))
            cells.append(cell(S("studio", after, f"{sid}.png"),
                              f"5. NEW studio photo — face {a.get('identity')}, hips {a.get('hip_frac')}", d))
            cells.append(cell(S("studio", before, f"{sid}.png"),
                              f"old studio photo — face {b.get('identity')}, hips {b.get('hip_frac')}", d))
            if tryon:
                for n in range(2):
                    p = next((S("tryon", t, f"{sid}-{n}.png") for t in reversed(tryon.split(","))
                              if os.path.exists(S("tryon", t, f"{sid}-{n}.png"))), None)
                    if p:
                        cells.append(cell(p, f"6. try-on {n + 1}", d))
            out.append('<div class=row>' + '<span class=arrow>→</span>'.join(cells) + "</div>")
    if prod_after:
        out.append("<h2>Item photos → product photos</h2>")
        from .items import ITEMS
        for iid, slot, name, _ in ITEMS:
            cells = [cell(S("items", f"SCENARIO-ITEM-{iid}.png"), f"phone photo: {name}", d),
                     cell(S("product", prod_after, f"{iid}.png"), "NEW product photo", d)]
            if prod_before:
                cells.append(cell(S("product", prod_before, f"{iid}.png"), "old product photo", d))
            out.append('<div class=row>' + '<span class=arrow>→</span>'.join(cells) + "</div>")
    out.append(EXTRA(d, S))
    path = os.path.join(d, "index.html")
    open(path, "w").write("\n".join(out))
    os.chmod(path, 0o600)
    return path


if __name__ == "__main__":
    a = sys.argv[1:] + [None] * 5
    print(build(a[0], a[1], a[2], a[3], a[4]))
