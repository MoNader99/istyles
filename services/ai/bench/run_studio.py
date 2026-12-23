"""Run the garment studio on photos and write outputs + a JSON report. Usage: run_studio.py OUTDIR IMG [IMG...]"""
import json, os, sys, time
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from PIL import Image
from istyles_ai import cutout, garment_studio as gs, studio

out = sys.argv[1]; os.makedirs(out, exist_ok=True)
seg = cutout.build()
report = []
for path in sys.argv[2:]:
    name = os.path.splitext(os.path.basename(path))[0]
    rec = {"input": name}
    t0 = time.time()
    try:
        sent, ra = gs.analyze(studio.load(path, 4032)); a = ra.data; rec["analysis"] = a; rec["t_analysis"] = ra.seconds
        photo = gs.make_photo(sent, a, seg); photo.save(f"{out}/{name}_photo.jpg", quality=92)
        rf = gs.draw_flat(sent, a); rec["t_flat"] = rf.seconds
        open(f"{out}/{name}_flat.svg", "w").write(rf.data["svg"])
        gs.render_svg(rf.data["svg"], f"{out}/{name}_flat.png")
        rq = gs.review(sent, photo, Image.open(f"{out}/{name}_flat.png"), a["garment"]["title"]); rec["qa"] = rq.data; rec["t_qa"] = rq.seconds
    except Exception as e:
        rec["error"] = f"{type(e).__name__}: {e}"
    rec["t_total"] = round(time.time() - t0, 1)
    report.append(rec); print(json.dumps({k: rec.get(k) for k in ("input", "t_total", "error")}), flush=True)
json.dump(report, open(f"{out}/report.json", "w"), indent=2)
