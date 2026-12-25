"""Mannequin assets for chosen wardrobe items (agreed with the redesign session, 2026-12-25).

Per item, from its ORIGINAL photo (read through the local API, kept in memory only):
  cutout.png  /garment/cutout: BiRefNet RGBA, full size of the photo
  front.png   /garment/front (soft pieces only): Nano Banana ghost-mannequin front view, RGBA
  item.json   {id, name, category, kind, shape, colors, files: {cutout, front}, costUsd}
into .local/lab/mannequin/<account>/<itemId>/, and the shape into WardrobeItem.aiLabels.shape (main DB), after
saving every item's previous aiLabels to .local/backups/. A photo with a visible face is skipped (nothing sent).

  .venv/bin/python -m lab.mannequin_assets SELECTION.json [--write-db]
SELECTION.json: {"founder": [{"id": ..., "kind": "top"}, ...], "yasmine": [...]}. Credentials from
.local/test-accounts.txt (never printed). Local API on :3000 and AI service on :8100.
"""
from __future__ import annotations
import io
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

import requests
from PIL import Image

from istyles_ai import garment, garment_ai

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
API, AI = "http://127.0.0.1:3000/v1", "http://127.0.0.1:8100"
OUT = os.path.join(ROOT, ".local", "lab", "mannequin")
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
KINDS = ("top", "outer", "dress", "bottom", "skirt", "shoes")


def api(path, body=None, token=None, raw=False):
    req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body else None,
                                 headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
                                 method="POST" if body else "GET")
    with urllib.request.urlopen(req, timeout=60) as r:
        d = r.read()
        return d if raw else json.loads(d)


def login(account: str) -> str:
    for line in open(os.path.join(ROOT, ".local", "test-accounts.txt")):
        parts = line.split()
        if len(parts) >= 2 and parts[0].startswith(account + "@"):
            res = api("/auth/login", {"email": parts[0], "password": parts[1]})
            return res.get("token") or res.get("accessToken") or res.get("session", {}).get("token")
    raise SystemExit(f"no local test account for {account}")


def psql(sql: str) -> str:
    env_line = next(l for l in open(os.path.join(ROOT, "apps", "api", ".env")) if l.startswith("DATABASE_URL="))
    url = env_line.split("=", 1)[1].strip()
    assert url.rstrip("/").endswith("/istyles"), "main DB only"      # never the redesign copy
    exe = next((p for p in ("/opt/homebrew/opt/postgresql@17/bin/psql", "/usr/local/bin/psql") if os.path.exists(p)), "psql")
    return subprocess.run([exe, url, "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], check=True, capture_output=True, text=True).stdout


def run_item(acct: str, token: str, it: dict, kind: str) -> dict:
    folder = os.path.join(OUT, acct, it["id"])
    os.makedirs(folder, exist_ok=True)
    data = api(f"/assets/{it['originalAssetId']}/content", token=token, raw=True)
    if garment_ai.shows_person(garment.load(data)):
        return {"id": it["id"], "skipped": "the photo shows a person"}
    t = time.time()
    a = requests.post(f"{AI}/garment/analyze", files={"image": data}, timeout=300).json()
    c = requests.post(f"{AI}/garment/cutout", files={"image": data}, timeout=300)
    c.raise_for_status()
    open(os.path.join(folder, "cutout.png"), "wb").write(c.content)
    files, cost = {"cutout": c.headers.get("x-cutout-source")}, 0.0
    if kind in garment_ai.FRONT_KINDS:
        f = requests.post(f"{AI}/garment/front", files={"image": data}, data={"kind": kind}, timeout=300)
        cost += float(f.headers.get("x-cost-usd") or 0)
        if f.status_code == 200:
            open(os.path.join(folder, "front.png"), "wb").write(f.content)
            files["front"] = f.headers.get("x-front-source")
        else:
            files["front"] = None
            print(f"  front view failed ({f.status_code}): {f.text[:160]}", flush=True)
    rec = {"id": it["id"], "name": it.get("name"), "category": (it.get("category") or {}).get("slug"), "kind": kind,
           "shape": a.get("shape"), "colors": it.get("colors") or a.get("colors"), "files": files,
           "costUsd": round(cost, 4), "analysis": {"source": a.get("attributes", {}).get("source"),
                                                    "type": a.get("attributes", {}).get("type")}}
    json.dump(rec, open(os.path.join(folder, "item.json"), "w"), indent=1)
    w, h = Image.open(io.BytesIO(c.content)).size
    print(f"  {acct} {kind:6} {str(it.get('name'))[:34]:34} {time.time() - t:5.1f}s cutout {w}x{h} "
          f"front {'yes' if files.get('front') else '-'} ${cost:.3f} shape {rec['shape']}", flush=True)
    return rec


def main():
    sel = json.load(open(sys.argv[1]))
    write_db = "--write-db" in sys.argv
    done = []
    for acct, chosen in sel.items():
        token = login(acct)
        items = {i["id"]: i for i in api("/wardrobe/items", token=token)}
        for ch in chosen:
            assert UUID.match(ch["id"]) and ch["kind"] in KINDS, ch
            done.append((acct, run_item(acct, token, items[ch["id"]], ch["kind"])))
    rows = [(a, r) for a, r in done if "skipped" not in r and r.get("shape")]
    print(f"\n{len(rows)} items written, {sum(1 for _, r in done if 'skipped' in r)} skipped, "
          f"front views ${sum(r.get('costUsd', 0) for _, r in done):.3f}")
    if write_db and rows:
        ids = ",".join(f"'{r['id']}'" for _, r in rows)
        before = psql(f'select json_agg(json_build_object(\'id\', id, \'aiLabels\', "aiLabels")) from "WardrobeItem" where id in ({ids})')
        os.makedirs(os.path.join(ROOT, ".local", "backups"), exist_ok=True)
        bk = os.path.join(ROOT, ".local", "backups", f"aiLabels-before-shape-{time.strftime('%Y%m%d%H%M%S')}.json")
        open(bk, "w").write(before)
        os.chmod(bk, 0o600)
        for _, r in rows:
            shape = json.dumps(r["shape"]).replace("'", "''")
            psql(f'update "WardrobeItem" set "aiLabels" = jsonb_set(coalesce("aiLabels"::jsonb, \'{{}}\'::jsonb), \'{{shape}}\', '
                 f"'{shape}'::jsonb) where id = '{r['id']}'")
        n = psql(f'select count(*) from "WardrobeItem" where id in ({ids}) and "aiLabels"->\'shape\' is not null').strip()
        print(f"aiLabels.shape written for {n}/{len(rows)} items; previous values saved to {bk}")


if __name__ == "__main__":
    main()
