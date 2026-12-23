"""Calls the local render API for each outfit and builds a comparison sheet.
usage: tryon_client.py PERSON OUTFITS.json OUTDIR [seeds]
OUTFITS.json: [{"name": "own", "items": [{"name": .., "slot": .., "wear": .., "file": ..}]}]"""
import base64, io, json, os, sys, time
import urllib.request, uuid
from PIL import Image, ImageDraw

API = "http://127.0.0.1:8100"


def post(path, fields, files):
    b = uuid.uuid4().hex
    body = io.BytesIO()
    for k, v in fields.items():
        body.write(f"--{b}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode())
    for k, fn in files:
        body.write(f"--{b}\r\nContent-Disposition: form-data; name=\"{k}\"; filename=\"{os.path.basename(fn)}\"\r\nContent-Type: image/jpeg\r\n\r\n".encode())
        body.write(open(fn, "rb").read()); body.write(b"\r\n")
    body.write(f"--{b}--\r\n".encode())
    req = urllib.request.Request(API + path, data=body.getvalue(), method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={b}"})
    with urllib.request.urlopen(req, timeout=600) as r:
        return json.loads(r.read())


def main():
    person, spec, out = sys.argv[1], json.load(open(sys.argv[2])), sys.argv[3]
    seeds = sys.argv[4] if len(sys.argv) > 4 else "1,2"
    os.makedirs(out, exist_ok=True)
    rows = []
    for o in spec:
        t = time.time()
        items = [{k: it[k] for k in ("name", "slot", "wear", "color", "details") if k in it} for it in o["items"]]
        r = post("/render/tryon", {"outfit": json.dumps(items), "seeds": seeds, "garment_side": os.environ.get("GSIDE", "768")},
                 [("person", person)] + [("garments", it["file"]) for it in o["items"]])
        print(o["name"], f"{time.time() - t:.1f}s wall", [i["seconds"] for i in r["images"]], r.get("worker"), flush=True)
        for i in r["images"]:
            print("   seed", i["seed"], "rank", i["rank"], i["check"]["colour_delta_e"], i["identity"], flush=True)
        ims = []
        for i in r["images"]:
            im = Image.open(io.BytesIO(base64.b64decode(i["png_b64"]))).convert("RGB")
            im.save(os.path.join(out, f"{o['name']}_s{i['seed']}.png")); ims.append(im)
        ims.sort(key=lambda im: 0)  # API order = best first
        open(os.path.join(out, f"{o['name']}_prompt.txt"), "w").write(r["prompt"])
        rows.append((o, ims))
    # sheet: per outfit row: outputs + garment thumbs
    th = 600
    sheet_rows = []
    for o, ims in rows:
        tiles = [im.resize((int(im.width * th / im.height), th)) for im in ims]
        g = [Image.open(it["file"]).convert("RGB") for it in o["items"]]
        gw = 200
        col = Image.new("RGB", (gw, th), "white")
        y = 0
        for gi in g:
            gi.thumbnail((gw, th // len(g))); col.paste(gi, (0, y)); y += th // len(g)
        tiles.append(col)
        row = Image.new("RGB", (sum(t.width for t in tiles) + 10 * len(tiles), th + 24), "white")
        x = 0
        for tl in tiles:
            row.paste(tl, (x, 24)); x += tl.width + 10
        ImageDraw.Draw(row).text((4, 4), o["name"], fill="black")
        sheet_rows.append(row)
    W = max(r.width for r in sheet_rows)
    sheet = Image.new("RGB", (W, sum(r.height for r in sheet_rows)), "white")
    y = 0
    for r in sheet_rows:
        sheet.paste(r, (0, y)); y += r.height
    sheet.save(os.path.join(out, "sheet.jpg"), quality=88)


if __name__ == "__main__":
    main()
