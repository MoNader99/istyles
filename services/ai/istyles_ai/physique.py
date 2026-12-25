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
        # "muscular arms" drew a bodybuilder on a fit man (2026-12-25)
        "athletic": "his own fit, athletic build: a firm chest, toned arms and legs and a flat stomach",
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


HEAD_PROMPT = ('Describe only this person\'s hair and facial hair. Reply with JSON only: {"hair": "hair colour, texture '
               'and length in 3-6 words", "beard": "facial hair in 2-5 words, or none"}')
_LENGTH = ("shaved", "buzzed", "short", "medium-length", "long")
_COLOUR = ("black", "dark brown", "brown", "dark", "blond", "auburn", "red", "grey", "gray", "white")
_TEXTURE = ("curly", "coily", "wavy", "straight")
_BEARD_KIND = ("stubble", "goatee", "moustache", "mustache")
_BEARD_SIZE = ("thick", "full", "short", "trimmed", "light")


def head_words(crops: list, who: str, head_covering: bool = False) -> dict:
    """Hair and facial hair in plain words, read by the local vision model from the person's face close-ups and voted
    over their photos (one dark night photo read "straight" where his three others read "curly", 2026-12-25). The
    studio drawing slicked his short curly hair back; the words keep the hair their own. Skin tone is not read: the
    same model called him "fair" in two photos and "dark" in two. Facial hair only for men. {} when offline."""
    from collections import Counter
    from . import gpu
    from .modesty import _json
    reads = [d for d in (_json(gpu.describe(c, HEAD_PROMPT, 60)) for c in crops if c is not None) if isinstance(d, dict)]
    if not reads:
        return {}

    def vote(field: str, words: tuple) -> str:
        hits = Counter()
        for d in reads:
            text = str(d.get(field) or "").lower()
            w = next((w for w in words if re.search(rf"\b{w}\b", text)), None)
            if w:
                hits[w] += 1
        return hits.most_common(1)[0][0] if hits else ""

    out = {}
    if not head_covering:
        hair = " ".join(w for w in (vote("hair", _LENGTH), vote("hair", _COLOUR), vote("hair", _TEXTURE)) if w)
        if hair:
            out["hair"] = hair.replace("gray", "grey") + " hair"
    if who == "man":
        none = sum(bool(re.search(r"\b(none|no|clean[- ]shaven)\b", str(d.get("beard") or "").lower())) for d in reads)
        if none * 2 < len(reads):
            kind, size, colour = vote("beard", _BEARD_KIND), vote("beard", _BEARD_SIZE), vote("beard", _COLOUR)
            if kind and sum(bool(re.search(rf"\b{kind}\b", str(d.get("beard") or "").lower())) for d in reads) * 2 <= len(reads):
                kind = ""          # one photo's "stubble" against two "thick" beards: a beard (most photos decide)
            beard = " ".join(w for w in (size, colour) if w)
            out["beard"] = (f"{colour + ' ' if colour else ''}{kind}" if kind else f"a {beard + ' ' if beard else ''}beard")
    return out


def muscular(b: dict, m: dict | None, who: str) -> bool:
    """A man in the BMI 27-32 band whose photo shows he is not overweight: the weight is muscle. BMI alone drew the
    founder (fit, gym-trained) with "a slightly thick waist" (2026-12-25); the overweight question is the reading
    that proved reliable (no false alarm in the 2026-12-24 lab), so only its clear "no" changes the word."""
    from .prompts import build_word
    return who == "man" and b.get("over") is False and build_word(m or {}) == "full-figured"


def from_measurements(m: dict | None, who: str, b: dict | None = None) -> str | None:
    """The build class from height and weight, on the same BMI bands as prompts.build_word (one scale: two
    different words in one prompt, "slim" and "average", disagreed, 2026-12-24); children are left to the photo."""
    from .prompts import build_word
    if who in ("boy", "girl", "child"):
        return None
    if muscular(b or {}, m, who):
        return "athletic"
    return {"slender": "slim", "slim": "slim", "average": "average", "full-figured": "curvy",
            "plus-size": "plus-size"}.get(build_word(m or {}))


def heavier(photo: dict, drawn: dict) -> bool:
    """The drawn body reads overweight while the photo clearly did not: the picture made the person heavier."""
    return photo.get("over") is False and drawn.get("build") == "plus-size"


def heavy(b: dict, m: dict | None = None, who: str = "") -> bool:
    """A heavy body: never slimmed (no leg stretch, no "loose clothes hide a smaller body" hint)."""
    return (from_measurements(m, who, b) or b.get("build")) == "plus-size"


def words(who: str, b: dict, m: dict | None = None) -> str:
    """The figure sentence for this person: their build in the words for a man, a woman or a child."""
    kind = "child" if who in ("boy", "girl", "child") else who if who in ("man", "woman") else ""
    if not kind:
        return ""
    build = from_measurements(m, who, b) or b.get("build")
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
