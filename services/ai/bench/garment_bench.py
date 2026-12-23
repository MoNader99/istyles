"""Garment pipeline check: /garment/check-photo, /garment/analyze, /garment/catalog for each photo; saves outputs.
usage: garment_bench.py OUTDIR PHOTO..."""
import json, os, sys, time
import urllib.request, uuid

API = "http://127.0.0.1:8100"


def post(path, file, fields=None):
    b = uuid.uuid4().hex
    body = b""
    for k, v in (fields or {}).items():
        body += f"--{b}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode()
    body += f"--{b}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"x.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n".encode()
    body += open(file, "rb").read() + f"\r\n--{b}--\r\n".encode()
    req = urllib.request.Request(API + path, data=body, method="POST", headers={"Content-Type": f"multipart/form-data; boundary={b}"})
    with urllib.request.urlopen(req, timeout=300) as r:
        return r.read(), dict(r.headers)


out = sys.argv[1]
os.makedirs(out, exist_ok=True)
for f in sys.argv[2:]:
    name = os.path.splitext(os.path.basename(f))[0].replace(" ", "_")
    t = time.time(); chk, _ = post("/garment/check-photo", f); t1 = time.time() - t
    t = time.time(); an, _ = post("/garment/analyze", f); t2 = time.time() - t
    a = json.loads(an)
    t = time.time(); png, h = post("/garment/catalog", f, {"what": ""}); t3 = time.time() - t
    open(os.path.join(out, f"{name}_catalog.png"), "wb").write(png)
    print(f"{name}: check {t1:.1f}s {json.loads(chk)['reasons']} | analyze {t2:.1f}s {json.dumps(a)} | catalog {t3:.1f}s {h.get('x-source') or h.get('X-Source')}", flush=True)
