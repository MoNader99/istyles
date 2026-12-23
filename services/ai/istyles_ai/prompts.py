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


def person(change: str) -> str:
    """The user's own photo, the same person and clothes, one change (pose, studio look)."""
    return compose("Image 1 shows a person. Show this exact same person",
                   PERSON_KEEP + ". Do not change the face, the clothes or the colours", change, PERSON_FRAME)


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


def person_edit(instruction: str, head_covering: bool = False) -> str:
    """A change the user asked for on their studio photo. Image 1: the current photo."""
    keep = "Identical face, hairstyle, skin tone, body shape and height; everything the change does not mention stays exactly as it is"
    if head_covering:
        keep += ", and the same head covering worn exactly as in image 1, over all of the hair"
    return compose("Image 1 shows a person. Show this exact same person", keep,
                   f"Make only this change: {instruction}", PERSON_FRAME)
