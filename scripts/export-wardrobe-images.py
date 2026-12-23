"""Download the decrypted processed images of the founder test account's wardrobe from the LOCAL API, for local AI tests.
Reads the test credentials from .local/test-accounts.txt and never prints them. Usage: export-wardrobe-images.py OUTDIR"""
import json, os, sys, urllib.request

API = "http://127.0.0.1:3000/v1"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
email, pw = next(l.split()[:2] for l in open(os.path.join(ROOT, ".local/test-accounts.txt")) if l.startswith("founder@"))


def call(path, body=None, token=None, raw=False):
    req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body else None,
                                 headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
                                 method="POST" if body else "GET")
    with urllib.request.urlopen(req, timeout=30) as r:
        data = r.read()
        return data if raw else json.loads(data)


login = call("/auth/login", {"email": email, "password": pw})
token = login.get("token") or login.get("accessToken") or login.get("session", {}).get("token")
page = call("/wardrobe/items", token=token)
items = page if isinstance(page, list) else page.get("items", [])
index = []
for it in items:
    aid = it.get("processedAssetId") or (it.get("processedAsset") or {}).get("id")
    if not aid:
        continue
    img = call(f"/assets/{aid}/content", token=token, raw=True)
    fn = f"{it['id']}.png"
    open(os.path.join(out, fn), "wb").write(img)
    index.append({"id": it["id"], "name": it["name"], "category": (it.get("category") or {}).get("slug"), "colors": it.get("colors"), "file": fn})
json.dump(index, open(os.path.join(out, "index.json"), "w"), indent=1)
print(f"exported {len(index)} images")
