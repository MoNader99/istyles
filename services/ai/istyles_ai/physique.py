"""Each person's own build for the studio photo (2026-12-24). One fixed figure per sex ("a clearly defined waist" for
every woman, "shoulders broader than the hips" for every man) drew everybody with the same body. The build is read
from the person's own photo by the local vision model (Qwen3-VL-2B on the PC; nothing leaves the machines), judged
under loose clothes, and turned into words for a man, a woman, a boy or a girl. Measurements, when the user gave
them, win over the photo. Unknown answers are dropped, never guessed: the prompt then says "as in image 1"."""
from __future__ import annotations

import json
import re

BUILD_PROMPT = (
    "Look at the body of the person in this photo. Loose or baggy clothes hang away from the body: judge the real body "
    "under them from the face, jaw, neck, wrists, hands and ankles and from where the fabric touches the body. "
    "Answer only with JSON: "
    '{"build": "slim" or "average" or "athletic" or "curvy" or "plus-size", '
    '"belly": "flat" or "slight" or "round", '
    '"shoulders": "narrow" or "average" or "broad", '
    '"hips": "narrow" or "average" or "wide", '
    '"height": "short" or "average" or "tall"}')
# 2026-12-24 lab (75 photos of 25 fictional people, baggy clothes): the 2B model answered "average" for nearly
# everyone to the build question above (all 21 slim photos, 9 of 18 plus-size ones), but "overweight?" yes/no
# found all 6 plus-size people with no false alarm; "thin?" was no better than chance. So only that answer is used.
OVER_PROMPT = "Is this person overweight, with a large belly or a wide heavy body? Answer yes or no."
CHOICES = {"build": ("slim", "average", "athletic", "curvy", "plus-size"), "belly": ("flat", "slight", "round"),
           "shoulders": ("narrow", "average", "broad"), "hips": ("narrow", "average", "wide"),
           "height": ("short", "average", "tall")}

# the figure for each build, in the words of the person it is for
FIGURE = {
    "woman": {
        "slim": "her own slim feminine figure: slender arms and legs, a slim waist, a modest bust and slim hips",
        "average": "her own natural feminine figure: a medium bust, a natural waist and medium hips",
        "athletic": "her own athletic feminine figure: toned arms and legs, a firm waist and a fit, strong build",
        "curvy": "her own curvy feminine figure: a full bust, a defined waist, wide rounded hips and full thighs",
        "plus-size": "her own plus-size feminine figure, exactly as heavy as in image 1: a full heavy bust, a full soft "
                     "belly, wide heavy hips, thick soft arms and thick full thighs",
    },
    "man": {
        "slim": "his own slim masculine build: a lean chest, slim arms and legs and a flat stomach",
        "average": "his own average masculine build: a natural chest, average arms and legs",
        "athletic": "his own athletic muscular build: broad shoulders, a defined chest and muscular arms",
        "curvy": "his own solid, sturdy masculine build: a broad solid chest, strong arms and legs and a slightly "
                 "thick waist",
        "plus-size": "his own heavy plus-size build, exactly as heavy as in image 1: a big round belly, a broad heavy "
                     "chest, thick arms, thick legs and a full face and neck",
    },
    "child": {
        "slim": "a slim child's body",
        "average": "an ordinary child's body for this age",
        "athletic": "a sporty child's body for this age",
        "curvy": "a sturdy, chubby child's body with a soft round tummy",
        "plus-size": "a chubby child's body exactly as in image 1: a big round tummy, full cheeks and thick arms and legs",
    },
}
# without measurements or a reading: the sex framing alone (a straight man's torso on women came back without it)
NEUTRAL = {"woman": "a woman's body", "man": "a man's body", "child": "a child's body for this age"}


def parse(text: str | None) -> dict:
    """The model's answer, keeping only the allowed values (anything else is unknown, never the closest guess)."""
    if not text:
        return {}
    m = re.search(r"\{.*\}", text, re.S)
    try:
        d = json.loads(m.group(0)) if m else {}
    except ValueError:
        return {}
    return {k: str(d[k]).strip().lower() for k in CHOICES if isinstance(d.get(k), str)
            and str(d[k]).strip().lower() in CHOICES[k]}


def from_overweight(text: str | None) -> dict:
    t = (text or "").strip().lower()
    return {"build": "plus-size"} if t.startswith("yes") else {"over": False} if t.startswith("no") else {}


def read(img) -> dict:
    """What the photo reliably shows about the build: {"build": "plus-size"} or {"over": False}; {} when the local
    model is offline or unsure. Anything finer (slim, athletic) is left to image 1 itself."""
    from . import gpu
    return from_overweight(gpu.describe(img, OVER_PROMPT, 8))


def from_measurements(m: dict | None, who: str) -> str | None:
    """The build class from height and weight, on the same BMI bands as prompts.build_word (one scale: two
    different words in one prompt, "slim" and "average", disagreed, 2026-12-24); children are left to the photo."""
    from .prompts import build_word
    if who in ("boy", "girl", "child"):
        return None
    return {"slender": "slim", "slim": "slim", "average": "average", "full-figured": "curvy",
            "plus-size": "plus-size"}.get(build_word(m or {}))


def heavy(b: dict, m: dict | None = None, who: str = "") -> bool:
    """A heavy body: never slimmed (no leg stretch, no "loose clothes hide a smaller body" hint)."""
    return (from_measurements(m, who) or b.get("build")) == "plus-size"


def words(who: str, b: dict, m: dict | None = None) -> str:
    """The figure sentence for this person: their build in the words for a man, a woman or a child."""
    kind = "child" if who in ("boy", "girl", "child") else who if who in ("man", "woman") else ""
    if not kind:
        return ""
    build = from_measurements(m, who) or b.get("build")
    if build is None:
        return NEUTRAL[kind]
    if kind == "woman" and build == "athletic" and b.get("hips") == "wide":
        build = "curvy"
    out = FIGURE[kind][build]
    extra = []
    if kind != "child":
        if b.get("belly") == "round" and build not in ("plus-size", "curvy"):
            extra.append("a round belly")
        if b.get("shoulders") in ("narrow", "broad") and not (kind == "man" and build == "athletic"):
            extra.append(f"{b['shoulders']} shoulders")
        if b.get("hips") in ("narrow", "wide") and build not in ("curvy", "plus-size"):
            extra.append(f"{b['hips']} hips")
        if b.get("height") in ("short", "tall") and not (m or {}).get("heightCm"):
            extra.append(f"{'a short' if b['height'] == 'short' else 'a tall'} stature")
    return out + (", with " + " and ".join(extra) if extra else "")
