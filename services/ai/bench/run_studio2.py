"""Draw -> review -> revise -> review, reusing a previous run's analyses.
Usage: run_studio2.py PREV_REPORT OUTDIR SRC_DIR"""
import json, os, sys, time
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from PIL import Image
from istyles_ai import cutout, garment_studio as gs, studio, claude_code as cc

prev, out, src = sys.argv[1:4]
os.makedirs(out, exist_ok=True)
seg = cutout.build()
report = []


def score(q):
    i = q["illustration"]
    return i["color_fidelity"] + i["proportions"] + i["details_correct"]


for old in json.load(open(prev)):
    name, a = old["input"], old["analysis"]
    rec = {"input": name, "photo_status": gs.photo_status(a), "rounds": []}
    t0 = time.time()
    try:
        sent = cc.prepare(studio.load(os.path.join(src, name + ".JPG"), 4032))
        photo = gs.make_photo(sent, a, seg); photo.save(f"{out}/{name}_photo.jpg", quality=92)
        title = a["garment"]["title"]
        r = gs.draw_flat(sent, a); svg = r.data["svg"]
        for rnd in range(3):
            png = f"{out}/{name}_flat_r{rnd}.png"
            open(png[:-4] + ".svg", "w").write(svg)
            gs.render_svg(svg, png)
            q = gs.review(sent, photo, Image.open(png), title).data
            rec["rounds"].append({"round": rnd, "illustration": q["illustration"], "photo": q["photo"],
                                  "publishable_illustration": q["publishable_illustration"],
                                  "publishable_photo": q["publishable_photo"], "must_fix": q["must_fix"], "score": score(q)})
            print(name, "round", rnd, "score", score(q), "/15", flush=True)
            if score(q) >= 14 or rnd == 2:
                break
            svg = gs.revise_flat(sent, title, svg, Image.open(png), q["must_fix"]).data["svg"]
    except Exception as e:
        rec["error"] = f"{type(e).__name__}: {e}"
    rec["t_total"] = round(time.time() - t0, 1)
    report.append(rec)
    print(json.dumps({"input": name, "t_total": rec["t_total"], "error": rec.get("error")}), flush=True)
json.dump(report, open(f"{out}/report.json", "w"), indent=2)
