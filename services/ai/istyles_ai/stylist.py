"""Stylist: outfit picks and one natural sentence per look.

Provider order from AI_RECOMMEND (e.g. Claude Haiku, then Gemini Flash-Lite, then the local Qwen3-VL-2B on the
home PC). Only wardrobe text is sent (item names, categories, colours, formality, warmth, occasion, weather):
never photos. Picks are validated against the wardrobe; the API keeps its explainable rules as the fallback.
"""
from __future__ import annotations
import json
import re

from . import gpu, providers
from .outfit_prompt import clean_text

SOURCE = "qwen3-vl-2b-instruct (PC GPU)"
MAX_LOOKS = 10


def _w(s, n: int = 40) -> str:
    """User text squeezed to one plain line (no newlines or symbols that could start new prompt instructions)."""
    return clean_text(str(s or ""), n)


def _piece(it: dict) -> str:
    bits = [b for b in (_w(it.get("category"), 20), _w(it.get("formality"), 20),
                        _w(it.get("warmth"), 10) and f"{_w(it.get('warmth'), 10)} warmth") if b]
    colour = ", ".join(_w(c, 20) for c in (it.get("colors") or [])[:2] if _w(c, 20))
    name = _w(it.get("name"), 60) or "piece"
    return f"{name}" + (f" ({colour})" if colour and colour.lower() not in name.lower() else "") + \
        (f" [{'; '.join(bits)}]" if bits else "")


def feel(t: float) -> str:
    """The temperature as a word: the small model reads 31°C in winter as cold unless told."""
    return "cold" if t <= 10 else "cool" if t <= 18 else "mild" if t <= 25 else "hot"


_COLD = re.compile(r"\b(cold|chilly|freezing|frosty|wintry)\b", re.I)
_HOT = re.compile(r"\b(hot|heat|warm day|scorching|sunny heat)\b", re.I)


def contradicts(sentence: str, weather: dict | None) -> bool:
    """True when the sentence calls today's weather the opposite of what it is; such a sentence is dropped."""
    t = (weather or {}).get("temp_c")
    if not isinstance(t, (int, float)):
        return False
    f = feel(t)
    return bool(f in ("mild", "hot") and _COLD.search(sentence)) or bool(f in ("cold", "cool") and _HOT.search(sentence))


def weather_text(w: dict | None) -> str:
    if not w:
        return ""
    parts = []
    if isinstance(w.get("temp_c"), (int, float)):
        parts.append(f"{round(w['temp_c'])}°C ({feel(w['temp_c'])})")
    if _w(w.get("condition"), 30):
        parts.append(_w(w.get("condition"), 30))
    return ", ".join(parts)


def build(looks: list[dict], occasion: str | None = None, season: str | None = None, weather: dict | None = None) -> str:
    ctx = [f"occasion: {_w(occasion, 40)}" if _w(occasion, 40) else "",
           f"season: {_w(season, 12)}" if _w(season, 12) else "",
           f"weather today: {weather_text(weather)}" if weather_text(weather) else ""]
    ctx = "; ".join(c for c in ctx if c) or "an ordinary day"
    lines = []
    for n, look in enumerate(looks, 1):
        pieces = "; ".join(_piece(it) for it in look.get("items", [])[:8])
        notes = _w(look.get("notes"), 160)
        lines.append(f"{n}. {pieces}" + (f" — notes: {notes}" if notes else ""))
    keys = ", ".join(f'"{n}": "..."' for n in range(1, len(looks) + 1))
    return (
        "You are a warm, concise personal stylist talking to your client. For each numbered look below, write ONE "
        "natural sentence (12 to 25 words) that tells them why this look works for them today. Name one concrete "
        "detail: a colour pairing, a layer, a texture or the fit. When the weather is given, say how the look suits "
        "it (for example a warm layer for a cold day, light pieces for heat). Talk to them as \"you\". Mention only "
        "pieces that are listed. No emojis, no lists, no quotation marks, no brand names.\n"
        f"Today: {ctx}.\n"
        "Looks:\n" + "\n".join(lines) + "\n"
        f"Reply with one JSON object and nothing else: {{{keys}}}"
    )


_EMOJI = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F]")


def clean_sentence(s) -> str | None:
    s = _EMOJI.sub("", re.sub(r"\s+", " ", str(s or ""))).strip().strip("\"'“”‘’").strip()
    if not s:
        return None
    m = re.match(r"(.+?[.!?])(\s|$)", s)          # first sentence only
    s = (m.group(1) if m else s).strip()
    if len(s) > 220:
        s = s[:217].rsplit(" ", 1)[0] + "…"
    if len(s.split()) < 5:
        return None
    if s[-1] not in ".!?…":
        s += "."
    return s[0].upper() + s[1:]


def parse(text: str | None, n: int) -> dict[int, str]:
    """Model answer -> {look number: sentence}. Accepts the asked JSON or a numbered list; drops anything unusable."""
    out: dict[int, str] = {}
    if not text:
        return out
    m = re.search(r"\{.*\}", text, re.S)
    if m:
        try:
            d = json.loads(m.group(0))
            for k, v in d.items():
                if str(k).strip().isdigit() and 1 <= int(k) <= n and (c := clean_sentence(v)):
                    out[int(k)] = c
        except ValueError:
            pass
    if not out:
        for k, v in re.findall(r"(?m)^\s*\"?(\d{1,2})\"?\s*[.:)\-]\s*(.+)$", text):
            if 1 <= int(k) <= n and (c := clean_sentence(v)):
                out.setdefault(int(k), c)
    return out


def reasons(looks: list[dict], occasion=None, season=None, weather=None) -> dict:
    looks = looks[:MAX_LOOKS]
    if not looks:
        return {"reasons": {}, "source": SOURCE}
    prompt = build(looks, occasion, season, weather)
    schema = {"type": "object", "additionalProperties": False, "required": [str(n) for n in range(1, len(looks) + 1)],
              "properties": {str(n): {"type": "string"} for n in range(1, len(looks) + 1)}}
    text, meta = providers.json_task("recommend", prompt, schema, local=lambda: gpu.chat(prompt, max_tokens=60 * len(looks) + 40),
                                     max_tokens=60 * len(looks) + 80)
    if text is None:
        return {"reasons": {}, "source": "unavailable (PC offline)"}
    source = _source(meta)
    got = {n: c for n, c in parse(text, len(looks)).items() if not contradicts(c, weather)}
    return {"reasons": {str(look.get("id", n)): got[n] for n, look in enumerate(looks, 1) if n in got}, "source": source,
            "ms": meta.get("ms")}


def _source(meta: dict) -> str:
    return {"claude": f"claude {meta.get('model')}", "gemini": f"gemini {meta.get('model')}"}.get(meta.get("provider"), SOURCE)


TOPS = {"tops"}
SLOT = {"tops": "top", "bottoms": "bottom", "dresses": "one-piece", "outerwear": "outer", "shoes": "shoes",
        "bags": "bag", "accessories": "accessory", "activewear": "any", "sleepwear": "any", "modestwear": "any"}


def valid_look(ids: list[str], items: dict[str, dict]) -> bool:
    """A wearable look: known items, no duplicates, a top+bottom or a one-piece, at most one of each other slot."""
    if len(ids) != len(set(ids)) or not 2 <= len(ids) <= 6 or any(i not in items for i in ids):
        return False
    cats = [items[i].get("category") for i in ids]
    slots = [SLOT.get(c or "", "any") for c in cats]
    for one in ("bottom", "one-piece", "outer", "shoes", "bag"):
        if slots.count(one) > 1:
            return False
    has_base = ("one-piece" in slots) or ("top" in slots and "bottom" in slots) or "any" in slots
    return has_base and not ("one-piece" in slots and "bottom" in slots)


def recommend(items: list[dict], count: int = 3, occasion=None, season=None, weather=None, styles=None,
              favorite_colors=None, avoid_colors=None) -> dict:
    """Wardrobe (text only) -> up to `count` outfits [{itemIds, reason}] from AI_RECOMMEND, validated."""
    items = [it for it in items if it.get("id")][:120]
    by_id = {str(it["id"]): it for it in items}
    short = {f"i{n}": str(it["id"]) for n, it in enumerate(items, 1)}   # short ids: fewer tokens, no uuids to mangle
    lines = [f"i{n}: {_piece(it)}" for n, it in enumerate(items, 1)]
    ctx = "; ".join(x for x in [
        f"occasion: {_w(occasion, 40)}" if _w(occasion, 40) else "", f"season: {_w(season, 12)}" if _w(season, 12) else "",
        f"weather today: {weather_text(weather)}" if weather_text(weather) else "",
        f"likes styles: {', '.join(_w(x, 20) for x in (styles or [])[:5])}" if styles else "",
        f"favourite colours: {', '.join(_w(x, 20) for x in (favorite_colors or [])[:5])}" if favorite_colors else "",
        f"avoid colours: {', '.join(_w(x, 20) for x in (avoid_colors or [])[:5])}" if avoid_colors else ""] if x) or "an ordinary day"
    prompt = (
        f"You are a personal stylist. Build {count} different outfits from this wardrobe for: {ctx}.\n"
        "Each outfit: a top and bottoms (or one dress or one-piece), plus shoes when there are any, optionally one "
        "outer layer and one bag or accessory. Use only the ids listed. Match colours and formality, dress for the "
        "weather (warm layers when cold, light pieces when hot), and avoid the colours to avoid. Vary the outfits.\n"
        "For each, write one warm sentence (12 to 25 words) to the client as \"you\" naming one concrete detail, "
        "no brand names, no emojis.\nWardrobe:\n" + "\n".join(lines))
    schema = {"type": "object", "additionalProperties": False, "required": ["outfits"], "properties": {"outfits": {
        "type": "array", "items": {"type": "object", "additionalProperties": False, "required": ["items", "reason"],
                                   "properties": {"items": {"type": "array", "items": {"type": "string"}},
                                                  "reason": {"type": "string"}}}}}}

    def check(text: str) -> bool:
        try:
            return bool(_looks(json.loads(text), short, by_id, weather))
        except ValueError:
            return False

    text, meta = providers.json_task("recommend", prompt, schema, local=None, max_tokens=120 * count + 100,
                                     validate=check)
    if text is None:
        return {"outfits": [], "source": "unavailable", "tried": meta.get("tried")}
    return {"outfits": _looks(json.loads(text), short, by_id, weather)[:count], "source": _source(meta),
            "ms": meta.get("ms"), "cached": meta.get("cached")}


def _looks(d: dict, short: dict, by_id: dict, weather) -> list[dict]:
    out, seen = [], set()
    for o in (d.get("outfits") or []) if isinstance(d, dict) else []:
        ids = [short.get(str(x).strip()) for x in (o.get("items") or [])]
        if None in ids or not valid_look(ids, by_id):
            continue
        key = frozenset(ids)
        if key in seen:
            continue
        seen.add(key)
        reason = clean_sentence(o.get("reason"))
        if reason and contradicts(reason, weather):
            reason = None
        out.append({"itemIds": ids, "reason": reason})
    return out
