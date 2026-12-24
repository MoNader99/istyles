"""Fictional test people (SCENARIO-*): everyday phone photos, often baggy clothes, made by FLUX on the PC.
Children are always fully clothed in ordinary everyday clothes. Run: PYTHONPATH=. .venv/bin/python -m lab.subjects"""
from __future__ import annotations

import os
import sys
import zlib

from . import lab

# who: man | woman | boy | girl ; hijab: covered hair ; build is part of the description (the truth to keep)
SUBJECTS = [
    ("M1", "man", False, "a 28-year-old Egyptian man with short black hair and a short trimmed beard, average build, "
                         "wearing an oversized grey hoodie and baggy light-blue jeans and white sneakers"),
    ("M2", "man", False, "a 47-year-old clean-shaven man with greying hair, heavy build with a round belly, wearing a loose "
                         "navy polo shirt, beige cargo trousers and brown shoes"),
    ("M3", "man", False, "a 22-year-old tall slim Black man with short twists, wearing a baggy white t-shirt, black joggers "
                         "and black sneakers"),
    ("M4", "man", False, "a 35-year-old East Asian man, muscular broad-shouldered build, short undercut hair, wearing an "
                         "unbuttoned oversized red flannel shirt over a black t-shirt, dark jeans and boots"),
    ("W1", "woman", False, "a 26-year-old Arab woman with long dark wavy hair, slim build, wearing an oversized beige knit "
                           "sweater, loose wide-leg cream trousers and white sneakers"),
    ("W2", "woman", False, "a 41-year-old woman with shoulder-length brown hair, curvy full-figured build, wearing a loose "
                           "floral maxi dress and sandals"),
    ("W3", "woman", False, "a 31-year-old petite East Asian woman with a short black bob, wearing a baggy denim jacket, "
                           "a loose grey t-shirt, baggy jeans and canvas shoes"),
    ("W4", "woman", False, "a 24-year-old tall athletic Black woman with long box braids, wearing an oversized purple "
                           "hoodie, black leggings and running shoes"),
    ("H1", "woman", True, "a 25-year-old slim woman wearing a beige hijab that covers all of her hair and neck, a loose long "
                          "black abaya and black flats"),
    ("H2", "woman", True, "a 36-year-old woman with a fuller figure wearing a navy blue hijab that covers all of her hair "
                          "and neck, an oversized long grey cardigan over a long-sleeved top, loose black trousers and sneakers"),
    ("H3", "woman", True, "a 21-year-old woman wearing a dusty-pink hijab that covers all of her hair and neck, an oversized "
                          "white hoodie, baggy wide-leg jeans and white sneakers"),
    # more body types (2026-12-24: one figure per sex gave everyone the same body)
    ("M5", "man", False, "a 39-year-old short stocky man with a shaved head and a full black beard, plus-size build with a "
                         "big round belly, wearing an oversized black t-shirt, loose grey sweatpants and slides"),
    ("M6", "man", False, "a 63-year-old thin elderly man with short white hair, wearing a loose beige cardigan over a "
                         "checked shirt, loose brown trousers and loafers"),
    ("W5", "woman", False, "a 34-year-old plus-size woman with curly red hair, a full round figure, wearing an oversized "
                           "black t-shirt dress over black leggings and sneakers"),
    ("W6", "woman", False, "a 29-year-old very tall slim woman with a straight boyish figure and a short blonde pixie cut, "
                           "wearing a baggy white shirt, loose khaki trousers and loafers"),
    ("H4", "woman", True, "a 45-year-old plus-size woman with a full round figure wearing a maroon hijab that covers all of "
                          "her hair and neck, a loose long black abaya and sneakers"),
    ("B4", "boy", False, "a 9-year-old overweight boy with a big round tummy, chubby arms and full round cheeks, short black hair, "
                         "wearing a blue t-shirt stretched over his tummy, grey sweatpants and sneakers"),
    ("G3", "girl", False, "a 10-year-old overweight girl with a round tummy, chubby arms and full round cheeks, a brown ponytail, "
                          "wearing a purple sweatshirt, jeans and sneakers"),
    ("B1", "boy", False, "a 7-year-old boy with short brown hair, wearing a red hoodie, blue jeans and sneakers"),
    ("B2", "boy", False, "an 11-year-old boy with short black curly hair, wearing a baggy green football jersey, black "
                         "track pants and sneakers"),
    ("B3", "boy", False, "a 14-year-old teenage boy, tall and lanky, wearing an oversized black hoodie, grey joggers and "
                         "sneakers"),
    ("G1", "girl", False, "an 8-year-old girl with long braided brown hair, wearing a pink sweatshirt, purple leggings and "
                          "sneakers"),
    ("G2", "girl", False, "a 12-year-old girl with shoulder-length black hair, wearing an oversized denim jacket over a "
                          "yellow t-shirt, loose jeans and sneakers"),
    ("K1", "girl", True, "a 10-year-old girl wearing a white hijab that covers all of her hair and neck, a long-sleeved "
                         "loose blue dress to the ankles and sneakers"),
    ("K2", "girl", True, "a 13-year-old girl wearing a black hijab that covers all of her hair and neck, a long loose beige "
                         "tunic, wide black trousers and sneakers"),
]

# the build each person really has (from their description): the truth a studio photo must keep
BUILD = {"M1": "average", "M2": "plus-size", "M3": "slim", "M4": "athletic", "M5": "plus-size", "M6": "slim",
         "W1": "slim", "W2": "curvy", "W3": "slim", "W4": "athletic", "W5": "plus-size", "W6": "slim",
         "H1": "slim", "H2": "curvy", "H3": "average", "H4": "plus-size",
         "B1": "average", "B2": "average", "B3": "slim", "B4": "plus-size",
         "G1": "average", "G2": "average", "G3": "plus-size", "K1": "average", "K2": "average"}
RANK = {"slim": 1, "average": 2, "athletic": 2.5, "curvy": 3, "plus-size": 4}

SCENES = {
    "A": "standing in a living room, full-length photo from head to feet, taken with a phone at chest height, "
         "natural indoor window light, casual everyday snapshot, realistic photo",
    "B": "standing outdoors on a sunny street, full-length photo from head to feet, taken with a phone, slightly "
         "from above, casual everyday snapshot, realistic photo",
    "C": "standing in a bedroom in dim warm evening light, photo from head to the knees, taken with a phone, casual "
         "everyday snapshot, realistic photo",
}


def starter_prompt(desc: str, scene: str) -> str:
    return f"A photo of {desc}, {SCENES[scene]}, looking at the camera with a relaxed natural expression."


def main(argv: list[str]):
    d = lab.out_dir("subjects")
    want = set(argv) if argv else None
    for sid, who, hijab, desc in SUBJECTS:
        for scene in ("A", "B", "C"):
            name = f"SCENARIO-{sid}{scene}"
            if want and sid not in want and name not in want:
                continue
            path = os.path.join(d, name + ".png")
            if os.path.exists(path):
                continue
            im, s = lab.gen(starter_prompt(desc, scene), w=768, h=1152, seed=zlib.crc32(name.encode()) % 1000)
            lab.save(im, path)
            print(name, s, lab.score(None, im), flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
