"""Every image prompt in one standard form, so each model reads the same structure and ONE request does the job
(nothing is asked twice, nothing is regenerated unless the user asks for a change):

    1 SUBJECT  what the input image(s) show and what the result shows
    2 KEEP     what must stay identical
    3 CHANGE   the one thing this request changes
    4 FRAME    framing, background and light (the shared studio standard)
    5 FINISH   photorealistic, sharp, no text, no watermark

Rules learned the hard way (each one broke real results):
- never name a feature the photo may lack: "beard" put beards on women;
- never negate a feature: "not tilted" tilted heads; say what is wanted instead;
- no gendered words: the same prompt serves every user;
- no garment feature words beyond the checked name: the model adds what the prompt mentions ("half-zip" redrew a
  button shirt as a pullover).
"""
import re

STUDIO = "a plain warm off-white seamless studio background, soft even lighting"
FINISH = "Photorealistic, sharp, no text, no watermark."
MAX_INSTRUCTION = 200


def compose(subject: str, keep: str, change: str, frame: str) -> str:
    parts = [p.strip().rstrip(".") for p in (subject, keep, change, frame) if p and p.strip()]
    return " ".join(p + "." for p in parts) + " " + FINISH


def product(what: str) -> str:
    """A closet piece as an e-commerce product photo (one request per piece)."""
    return compose(
        f"Professional e-commerce product photo of this exact {what}, shown alone",
        "Keep the garment identical to the photo: the same colour, fabric texture, pattern, stitching, buttons, "
        "labels and proportions",
        "Lay it perfectly flat and neatly pressed, and remove everything that is not this garment",
        f"Front view, centred, the whole garment in frame with even margins, on {STUDIO}, soft natural shadow")


PERSON_KEEP = ("Identical face, hairstyle, skin tone, body shape and height, wearing exactly the same clothes and "
               "shoes with the same colours, fit and details")
PERSON_FRAME = (f"Head held straight and upright, face looking directly into the camera. Full body from head to "
                f"feet in frame, on {STUDIO}")


def person(change: str, m: dict | None = None) -> str:
    """The user's own photo, the same person and clothes, one change (pose, studio look). m: saved measurements."""
    return compose("Image 1 shows a person. Show this exact same person",
                   PERSON_KEEP + ". " + body(m), change, PERSON_FRAME)


def clean_instruction(text: str) -> str:
    """The user's own words for a change: one line, printable, at most 200 characters. Empty when unusable."""
    t = re.sub(r"[\x00-\x1f\x7f]+", " ", text or "")
    t = re.sub(r"\s+", " ", t).strip().strip('"').strip()
    return t[:MAX_INSTRUCTION] if len(t) >= 3 else ""


def product_edit(instruction: str) -> str:
    """A change the user asked for on a product photo. Image 1: the current photo; image 2: the real garment."""
    return compose(
        "Image 1 is a product photo of a garment; image 2 is the original photo of the same real garment",
        "Keep everything else in image 1 exactly as it is: the same garment, colours, fabric texture, pattern, "
        "proportions and framing, true to the real garment in image 2",
        f"Make only this change: {instruction}",
        f"The whole garment alone, centred, on {STUDIO}, soft natural shadow")


REMOVE = re.compile(r"^\s*(?:please\s+)?(?:remove|take\s+off|take\s+away|get\s+rid\s+of|no)\s+(?:the\s+|her\s+|his\s+|their\s+|my\s+|this\s+)?(.{2,60}?)\s*[.!]?\s*$", re.I)


def removed(instruction: str) -> str:
    """The piece a "remove the X" / "take off the X" change takes away, else ''."""
    m = REMOVE.match(instruction or "")
    return m.group(1) if m else ""


def change_words(instruction: str, under: str = "") -> str:
    """The user's words as the CHANGE. "remove the jacket" alone left a lighter jacket in place (2026-12-24): a
    removal tells what happened and what shows instead, so the model redraws the layer underneath."""
    x = removed(instruction)
    if x:
        # naming the layer underneath is what works: "the knit jumper is now the outer layer" removed the jacket in
        # 3 of 3 tries; "the clothes underneath" kept it in 3 of 3 (2026-12-24). under: from the local vision model.
        if under:
            return (f"The person has taken off the {x} and put it away: the {under} is now the outer layer, fully "
                    "visible with its own sleeves, colour and fit")
        return (f"The person has taken off the {x} and put it away: the clothes that were under the {x} are now the "
                "outer layer, fully visible with their own sleeves, colour and fit")
    return f"Make only this change: {instruction}"


def person_edit(instruction: str, head_covering: bool = False, m: dict | None = None, under: str = "") -> str:
    """A change the user asked for on their studio photo or a try-on picture. Image 1: the current photo."""
    keep = "Identical face, hairstyle, skin tone, body shape and height; everything the change does not mention stays exactly as it is"
    if head_covering:
        keep += ", and the same head covering worn exactly as in image 1, over all of the hair"
    return compose("Image 1 shows a person. Show this exact same person", keep + ". " + body(m),
                   change_words(instruction, under), PERSON_FRAME)


# --- the user's real body: from their saved measurements, so loose clothes in a photo never read as a larger body ---
BODY_FIELDS = {"heightCm": ("tall", "cm"), "weightKg": ("weight", "kg"), "chestCm": ("chest", "cm"),
               "waistCm": ("waist", "cm"), "hipsCm": ("hips", "cm"), "shoulderCm": ("shoulders", "cm")}


def build_word(m: dict, who: str = "", muscular: bool = False) -> str:
    """A build word from height and weight (BMI bands), in a man's words for a man ("full-figured" on a man drew a
    belly he does not have, 2026-12-24). Empty without both. muscular: a man whose photo shows he is not overweight
    (physique.muscular): his BMI 27-32 is muscle, and "solid, sturdy" drew the founder chunky (2026-12-25)."""
    try:
        h, w = float(m["heightCm"]) / 100, float(m["weightKg"])
    except (KeyError, TypeError, ValueError):
        return ""
    if not (1.0 <= h <= 2.6 and 25 <= w <= 400):
        return ""
    bmi = w / (h * h)
    band = ("slender" if bmi < 18.5 else "slim" if bmi < 23 else "average" if bmi < 27
            else "full-figured" if bmi < 32 else "plus-size")
    if who == "man":
        if muscular and band == "full-figured":
            return "fit, athletic"
        return {"full-figured": "solid, sturdy", "plus-size": "heavy-set"}.get(band, band)
    return band


def body(m: dict | None, loose_hint: bool = False, who: str = "", muscular: bool = False) -> str:
    """One sentence on the body to draw. With measurements: the build and the numbers. Without: the body as in image 1;
    loose_hint (the studio photo, where the clothes are replaced): read it from the face, neck, wrists and ankles rather
    than from loose fabric. Elsewhere the hint is left out: naming clothing made the model keep a garment (2026-12-24)."""
    m = {k: v for k, v in (m or {}).items() if k in BODY_FIELDS and isinstance(v, (int, float)) and v > 0}
    if not m:
        if loose_hint:
            return ("Body: the person's real body size and shape as shown by their face, neck, wrists and ankles in image 1; "
                    "loose clothing in image 1 hangs loosely over a body of that size")
        return "Body: exactly the same body size, shape and proportions as in image 1"
    word = build_word(m, who, muscular)
    nums = ", ".join(f"{round(m[k])} {BODY_FIELDS[k][1]} {BODY_FIELDS[k][0]}" if k == "heightCm"
                     else f"{BODY_FIELDS[k][0]} {round(m[k])} {BODY_FIELDS[k][1]}" for k in BODY_FIELDS if k in m)
    return (f"Body: a {word + ' build, ' if word else ''}{nums}; draw exactly this body size and these proportions, "
            "with every garment fitting this real body")


FACE_REF = ("Image {n} is a close-up of this person's face: draw the face exactly like it, the same eyes, eyebrows, nose, "
            "lips, jawline and skin, sharp and natural, at the size and angle of the head in image 1")


BASICS = {
    # the standard basics, cut for the person (men's chinos on a woman made her look like a man)
    ("man", False): "a plain white fitted men's crew-neck t-shirt, dark grey men's slim straight-leg trousers and plain white sneakers",
    ("woman", False): "a plain white fitted women's scoop-neck t-shirt tucked in, high-waisted black women's skinny jeans and plain white sneakers",
    ("woman", True): "a plain white fitted women's long-sleeve top to the wrists, tucked in, high-waisted black women's slim straight jeans to the ankles and plain white sneakers",
    ("child", False): "a plain white children's crew-neck t-shirt, dark blue children's straight-leg jeans and plain white sneakers",
    ("child", True): "a plain white children's long-sleeve top to the wrists, dark blue children's straight-leg jeans to the ankles and plain white sneakers",
    ("", False): "a plain white fitted crew-neck t-shirt, fitted dark grey straight-leg trousers and plain white sneakers",
    ("", True): "a plain white fitted long-sleeve top to the wrists, fitted dark grey straight-leg trousers to the ankles and plain white sneakers",
}
AGE = {"adult": "the same age as in image 1",
       # without it every child came out as a teenager or an adult (2026-12-24)
       "child": "exactly the same age as in image 1: a young child with a child's face, height and body"}
LEGS = {"adult": "true-to-life proportions with long legs: the legs from the hips to the soles are clearly longer than "
                 "the torso from the shoulders to the hips",
        "child": "true-to-life proportions for a child of this exact age"}
CAMERA = ("photographed from a distance with an 85 mm lens and the camera at waist height, so the whole body has natural "
          "undistorted proportions")


def studio_model(pose_words: str, m: dict | None = None, head_covering: bool = False, face_image: int | None = None,
                 who: str = "", build: dict | None = None, face_count: int = 1, head: dict | None = None) -> str:
    """The standard base picture of a user: the same face and age, their true build, plain fitted basics cut for them,
    the studio stage. Every try-on starts from it, so a baggy starting photo never makes the body look larger.
    who: man | woman | boy | girl | child | "" (the profile's own choice; unknown stays neutral, never guessed).
    build: this person's build read from their photo (physique.read); the figure is theirs, not one per sex."""
    from . import physique
    child = who in ("boy", "girl", "child")
    noun = who or "person"
    age = AGE["child" if child else "adult"]
    if head_covering:
        keep = (f"Identical face, skin tone and height, {age}, with both eyes clearly visible and looking into the camera, "
                "and the same head covering worn exactly as in image 1, over all of the hair and the neck")
    else:
        keep = (f"Identical face, hairstyle, skin tone and height, {age}, with both eyes clearly visible and looking into "
                "the camera and any glasses or sunglasses taken off")
    if face_image and face_count > 1:   # close-ups from several of the person's photos (person_prep.best_faces)
        nums = ", ".join(str(face_image + i) for i in range(face_count - 1)) + f" and {face_image + face_count - 1}"
        keep += (f". Images {nums} are close-ups of this same person's face from other photos: draw the face exactly "
                 "like them, the same eyes, eyebrows, nose, lips, jawline, facial hair and skin tone, sharp and natural")
    elif face_image:
        keep += ". " + FACE_REF.format(n=face_image).replace(", at the size and angle of the head in image 1", "")
    pos = "her" if who in ("woman", "girl") else "his" if who in ("man", "boy") else "their"
    # 2026-12-25, the founder's mirror selfies and beach photo: the drawn face was a polished generic model with
    # slicked hair and lighter skin. These words (with a second face close-up) took his face match over all of his
    # photos from 0.29-0.38 to 0.45-0.47
    if face_image:
        keep += (". The face close-ups may come from mirror selfies: ignore the phone, the hand and the downward look; "
                 "the whole face is uncovered and looks straight into the camera")
    if (head or {}).get("hair") and not head_covering:
        keep += f". {pos.capitalize()} own hair exactly as in {pos} photos: {head['hair']}, not restyled or slicked back"
    if (head or {}).get("beard") and who == "man":
        keep += f". {pos.capitalize()} own facial hair: {head['beard']}"
    if face_image:
        keep += f". {pos.capitalize()} exact skin tone from image {face_image}, never lighter"
    keep += f". A real everyday {noun}, not a fashion model: do not beautify, slim or smooth {pos} face"
    # a heavy body: "loose clothing hangs over a body of that size" made heavy people slimmer (2026-12-24)
    shape = (body(m, loose_hint=True, who=who, muscular=physique.muscular(build or {}, m, who))
             if not physique.heavy(build or {}, m, who) or m else
             "Body: exactly the same heavy body size, weight and shape as in image 1, under the loose clothes")
    figure = physique.words(who, build or {}, m)
    if figure:
        shape += "; " + figure
    if who:
        shape += "; " + LEGS["child" if child else "adult"]
    pron = "her" if who in ("woman", "girl") else "him" if who in ("man", "boy") else "them"
    clothes = BASICS[("child" if child else who if who in ("man", "woman") else "", bool(head_covering) and who != "man")]
    return compose(f"Image 1 shows a {noun}. Show this exact same {noun} as a clean full-length studio photo of a real person",
                   keep + ". " + shape, f"Dress {pron} in simple fitted basics: {clothes}. Pose: {pose_words}",
                   PERSON_FRAME + ", " + CAMERA)
