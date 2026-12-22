"""Benchmark FASHN VTON (Apache-only path) on this Mac. Usage: python bench/bench_tryon.py [mps|cpu] [steps...]"""
import json, os, sys, time, threading
import psutil, torch
from PIL import Image
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from istyles_ai import tryon

dev = sys.argv[1] if len(sys.argv) > 1 else "mps"
steps_list = [int(s) for s in sys.argv[2:]] or [20]
proc = psutil.Process(); peak = {"rss": 0}
stop = False
def sample():
    while not stop:
        peak["rss"] = max(peak["rss"], proc.memory_info().rss); time.sleep(0.2)
threading.Thread(target=sample, daemon=True).start()

ex = os.path.join(os.path.dirname(__file__), "..", "vendor", "fashn-vton-1.5", "examples", "data")
person = Image.open(os.path.join(ex, "model.webp")).convert("RGB")
garment = Image.open(os.path.join(ex, "garment.webp")).convert("RGB")
t = time.time(); pipe = tryon.build(dev, os.environ.get("TRYON_DTYPE")); load_s = time.time() - t
out = {"device": dev, "dtype": os.environ.get("TRYON_DTYPE", "fp32"), "torch": torch.__version__, "load_s": round(load_s, 1), "runs": []}
for steps in steps_list:
    t = time.time(); imgs = tryon.run(pipe, person, garment, "tops", steps=steps)
    if dev == "mps": torch.mps.synchronize()
    dt = time.time() - t
    imgs[0].save(os.path.join(os.path.dirname(__file__), f"out_{dev}_{os.environ.get('TRYON_DTYPE','fp32')}_{steps}.png"))
    out["runs"].append({"steps": steps, "seconds": round(dt, 1), "size": imgs[0].size})
stop = True
out["peak_rss_gb"] = round(peak["rss"] / 1e9, 2)
if dev == "mps": out["mps_driver_gb"] = round(torch.mps.driver_allocated_memory() / 1e9, 2)
print(json.dumps(out))
