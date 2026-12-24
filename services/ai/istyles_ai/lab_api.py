"""Lab endpoints (this machine only): LoRA training runs on the home PC and their files. Training data is synthetic
(fictional SCENARIO-* people made by the local model); it is served to the PC from .local/lab/pc/<run>/ by the LAN
gateway, to the PC's own address only. Nothing here is used by the app unless a LoRA is explicitly configured."""
from __future__ import annotations

import base64
import json
import os
import re
import secrets

import asyncio
import io

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from PIL import Image

from .render import BROKER, Job, _client_local

router = APIRouter()
LAB = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".local", "lab"))
NAME = re.compile(r"[A-Za-z0-9_\-]{1,40}")


def _name(s: str) -> str:
    if not NAME.fullmatch(s or ""):
        raise HTTPException(422, "name: letters, digits, - and _ only")
    return s


async def _run(kind: str, extra: dict, timeout: float = 120) -> dict:
    job = Job(secrets.token_hex(8), kind, "", [], extra=extra, timeout=timeout)
    return await BROKER.run(job)


@router.post("/lab/train")
async def lab_train(request: Request, name: str = Form(...), config: str = Form(...)):
    """Start a run: the dataset is every file under .local/lab/pc/<name>/ (sub/file), config is ai-toolkit YAML
    with {RUN} for the run folder on the PC."""
    _client_local(request)
    name = _name(name)
    root = os.path.join(LAB, "pc", name)
    files = sorted(f"{d}/{f}" for d in os.listdir(root) if os.path.isdir(os.path.join(root, d))
                   for f in os.listdir(os.path.join(root, d)) if not f.startswith("."))
    return await _run("train", {"name": name, "config": config, "files": files}, timeout=1800)


@router.post("/lab/train/status")
async def lab_train_status(request: Request, name: str = Form("")):
    _client_local(request)
    return await _run("train_status", {"name": _name(name) if name else None})


@router.post("/lab/train/stop")
async def lab_train_stop(request: Request):
    _client_local(request)
    return await _run("train_stop", {})


@router.post("/lab/train/fetch")
async def lab_train_fetch(request: Request, name: str = Form(...), file: str = Form(...)):
    """Copy a file of a run (a LoRA checkpoint or a sample image) to .local/lab/loras/<name>/."""
    _client_local(request)
    name = _name(name)
    if ".." in file or not re.fullmatch(r"[A-Za-z0-9_\-./]{1,160}", file):
        raise HTTPException(422, "bad file")
    res = await _run("train_fetch", {"name": name, "file": file}, timeout=300)
    d = os.path.join(LAB, "loras", name)
    os.makedirs(d, exist_ok=True)
    path = os.path.join(d, os.path.basename(file))
    with open(path, "wb") as f:
        f.write(base64.b64decode(res["b64"]))
    return {"saved": path, "bytes": res["bytes"]}


def lora_spec(lora: str) -> dict | None:
    """'' or JSON {"name", "file", "scale"} for /render/raw (lab only)."""
    if not lora:
        return None
    d = json.loads(lora)
    _name(d.get("name", ""))
    if ".." in str(d.get("file", "")):
        raise HTTPException(422, "bad lora file")
    return {"name": d["name"], "file": str(d["file"]), "scale": float(d.get("scale", 1.0))}


@router.post("/lab/describe")
async def lab_describe(request: Request, image: UploadFile = File(...), prompt: str = Form(...), max_tokens: int = Form(120)):
    """The local vision model's answer about one image (Qwen3-VL-2B on the PC), for scoring lab results."""
    _client_local(request)
    from . import gpu
    img = Image.open(io.BytesIO(await image.read())).convert("RGB")
    return {"text": await asyncio.to_thread(gpu.describe, img, prompt, max(16, min(int(max_tokens), 400)))}


@router.post("/lab/tryon")
async def lab_tryon(request: Request, person: UploadFile = File(...), garments: list[UploadFile] = File(...),
                    outfit: str = Form(...), rules: str = Form(""), seeds: str = Form("1"), person_side: int = Form(768),
                    size: str = Form("")):
    """Lab diagnostics for the fictional SCENARIO-* subjects: the try-on images WITH the dress-rule verdict, so a
    blocked result can be looked at and the prompt fixed. The app's /render/tryon still never returns a blocked one."""
    _client_local(request)
    from . import modesty, outfit_prompt, render
    items = [outfit_prompt.Item.parse(x) for x in json.loads(outfit)]
    dress = modesty.Rules.parse(rules)
    p_data = await render._read_bytes(person)
    g_imgs = [render._decode(await render._read_bytes(g)) for g in garments]
    cover = modesty.cover_layers(items, g_imgs) if dress.hijab else {}
    res, extra = await render._flux_tryon(p_data, items, g_imgs, "studio", 384, max(512, min(int(person_side), 1248)),
                                          4, seeds, "png", 0, dress, cover, None, False,
                                          tuple(int(v) for v in size.split("x")) if size else None)
    verdict = await asyncio.to_thread(render._dress_check, res, dress, items, cover)
    return {"images": res["images"], "verdict": verdict, "cover": cover, "prompt": extra.get("prompt")}
