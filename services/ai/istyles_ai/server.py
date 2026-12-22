"""Local AI service. Binds to loopback only. Never logs image content."""
from __future__ import annotations
import asyncio
import io
import os
import time

import psutil
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import Response

from . import garment, models

MAX_BYTES = 15 * 1024 * 1024
app = FastAPI(title="I Styles local AI", version="0.1.0")
_sem = asyncio.Semaphore(int(os.environ.get("AI_CONCURRENCY", "1")))  # one heavy job at a time


async def read(f: UploadFile) -> bytes:
    data = await f.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "image too large")
    return data


@app.get("/health")
def health():
    return {"status": "ok", **models.status(), "rss_mb": round(psutil.Process().memory_info().rss / 1e6)}


@app.post("/garment/analyze")
async def analyze(image: UploadFile = File(...)):
    data = await read(image)
    async with _sem:
        return await asyncio.to_thread(garment.analyze, data)


@app.post("/garment/catalog")
async def catalog(image: UploadFile = File(...)):
    data = await read(image)
    async with _sem:
        png = await asyncio.to_thread(garment.catalog, data)
    return Response(png, media_type="image/png")
