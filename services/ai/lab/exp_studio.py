"""Studio base photo experiments on the fictional subjects. Each config = prompt version + size + refs + steps.
Run: PYTHONPATH=. .venv/bin/python -m lab.exp_studio <config> [subject ...]"""
from __future__ import annotations

import os
import sys
import time

from PIL import Image

from istyles_ai import person_prep, pose, prompts
from . import lab, proportion
from .subjects import BUILD, SUBJECTS

WHO = {sid: (who, hijab) for sid, who, hijab, _ in SUBJECTS}
BASE = {"man": "boxers", "woman": "bra_briefs", "boy": "", "girl": ""}
DEFAULT = ["M1A", "M2B", "M3C", "W1A", "W2A", "W3C", "H1A", "H2B", "B1A", "B3B", "G1A", "G2C", "K1A", "K2B"]

# ---------- candidate prompt (iterated here, then moved into prompts.py) ----------

FIGURE = {
    "woman": "a woman's body with feminine proportions: shoulders narrower than the hips, a soft rounded bust, a clearly "
             "defined waist and gently curved hips and thighs",
    "man": "a man's body with masculine proportions: shoulders broader than the hips and a straight waist",
    "boy": "a child's body with the natural proportions of a boy this age",
    "girl": "a child's body with the natural proportions of a girl this age",
}
CLOTHES = {
    ("man", False): "a plain white fitted men's crew-neck t-shirt, dark grey men's slim straight-leg trousers and plain white sneakers",
    ("woman", False): "a plain white fitted women's scoop-neck t-shirt tucked in, high-waisted black women's skinny jeans and plain white sneakers",
    ("woman", True): "a plain white fitted women's long-sleeve top to the wrists, tucked in, high-waisted black women's slim straight jeans to the ankles and plain white sneakers",
    ("boy", False): "a plain white children's crew-neck t-shirt, dark blue children's straight-leg jeans and plain white sneakers",
    ("girl", False): "a plain white children's crew-neck t-shirt, dark blue children's straight-leg jeans and plain white sneakers",
    ("girl", True): "a plain white children's long-sleeve top to the wrists, dark blue children's straight-leg jeans to the ankles and plain white sneakers",
}
# the studio pose: both feet flat on the floor (a bent knee made women kick a leg up, 2026-12-24)
STUDIO_POSE = {
    "man": "standing tall and facing the camera, feet hip-width apart and both flat on the floor, shoulders relaxed and "
           "squared, arms hanging relaxed at the sides with the hands empty",
    "woman": "standing facing the camera in a relaxed catalogue pose, both feet flat on the floor a little apart, the "
             "weight resting slightly more on one leg so the hips tilt gently, shoulders relaxed, arms hanging softly at "
             "the sides with a slight bend at the elbows and the hands empty",
    "boy": "standing naturally facing the camera, feet a little apart and both flat on the floor, arms relaxed at the "
           "sides with the hands empty, a friendly relaxed expression",
    "girl": "standing naturally facing the camera, feet a little apart and both flat on the floor, arms relaxed at the "
            "sides with the hands empty, a friendly relaxed expression",
}
AGE = {"man": "the same age as in image 1", "woman": "the same age as in image 1",
       "boy": "exactly the same age as in image 1: a young child with a child's face, height and body",
       "girl": "exactly the same age as in image 1: a young child with a child's face, height and body"}
PROPORTION = {
    # realistic head-to-height: adults about 7.5 heads tall, a 7-year-old about 6, a 12-year-old about 7
    "adult": "true-to-life adult proportions: the head is small compared with the body, about one eighth of the full "
             "height, with a long neck, long torso and long legs",
    "child": "true-to-life proportions for a child of this age, with the head size, limb length and height of this exact child",
}


def studio_prompt(cfg: dict, who: str, hijab: bool, m: dict | None, face_n: int | None, pose_id: str = "front_relaxed") -> str:
    v = cfg["prompt"]
    if v == "prod":   # the production prompt as it is now (the person's own build when given)
        return prompts.studio_model(pose.studio_words(who), m, head_covering=hijab, face_image=face_n, who=who,
                                    build=cfg.get("_build"))
    child = who in ("boy", "girl")
    sex = "man" if who in ("man", "boy") else "woman"
    keep = ("Identical face, hairstyle, skin tone and height, " + AGE[who] + ", with both eyes clearly visible and looking "
            "into the camera and any glasses or sunglasses taken off")
    if hijab:
        keep = ("Identical face, skin tone and height, " + AGE[who] + ", with both eyes clearly visible and looking into "
                "the camera, and the same head covering worn exactly as in image 1, over all of the hair and the neck")
    if face_n:
        keep += ". " + prompts.FACE_REF.format(n=face_n).replace(", at the size and angle of the head in image 1", "")
    shape = prompts.body(m, loose_hint=True) + "; " + FIGURE[who]
    if "prop" in v:
        shape += "; " + PROPORTION["child" if child else "adult"]
    if "legs" in v:
        shape += ("; true-to-life proportions with long legs: the legs from the hips to the soles are clearly longer than "
                  "the torso from the shoulders to the hips" if not child else
                  "; true-to-life proportions for a child of this exact age")
    pw = STUDIO_POSE[who] if "pose2" in v else pose.pose_words(pose_id, sex)
    her = "her" if sex == "woman" else "him"
    subject = (f"Image 1 shows a {who}. Show this exact same {who} as a premium full-length fashion e-commerce studio photo"
               if "pro" in v else f"Image 1 shows a {who}. Show this exact same {who} as a clean fashion studio model photo")
    frame = prompts.PERSON_FRAME
    if "cam" in v:
        frame += (", photographed from a distance with an 85 mm lens and the camera at waist height, so the whole body has "
                  "natural undistorted proportions")
    if "light" in v:
        frame += ", professional soft-box studio lighting, crisp focus on the face, high detail skin and eyes"
    return prompts.compose(subject, keep + ". " + shape,
                           f"Dress {her} in simple fitted basics: {CLOTHES[(who, hijab)]}. Pose: {pw}", frame)


CONFIGS = {
    "prod":      {"prompt": "prod", "size": (768, 1152), "face": True, "steps": 4},
    # each person's own build: read from their photo (production) or the true one (the upper bound)
    "dyn1024": {"prompt": "prod", "size": (1024, 1536), "face": True, "steps": 4, "fix": True, "build": "read"},
    "truth1024": {"prompt": "prod", "size": (1024, 1536), "face": True, "steps": 4, "fix": True, "build": "truth"},
    "neutral1024": {"prompt": "prod", "size": (1024, 1536), "face": True, "steps": 4, "fix": True, "build": "none"},
    "over1024": {"prompt": "prod", "size": (1024, 1536), "face": True, "steps": 4, "fix": True, "build": "over"},
    # v3: read from the unstretched photo, no leg stretch for a heavy body, heavy-body wording (prompts.studio_model)
    "v3_1024": {"prompt": "prod", "size": (1024, 1536), "face": True, "steps": 4, "fix": "auto", "build": "over"},
    "v3nofix1024": {"prompt": "prod", "size": (1024, 1536), "face": True, "steps": 4, "fix": False, "build": "over"},
    "prod1024":  {"prompt": "prod", "size": (1024, 1536), "face": True, "steps": 4},
    "v2":        {"prompt": "v2", "size": (768, 1152), "face": True, "steps": 4},
    "v2prop":    {"prompt": "v2prop", "size": (768, 1152), "face": True, "steps": 4},
    "v2prop1024": {"prompt": "v2prop", "size": (1024, 1536), "face": True, "steps": 4},
    "v2proplight1024": {"prompt": "v2prop-pro-light", "size": (1024, 1536), "face": True, "steps": 4},
    "v2prop1024s6": {"prompt": "v2prop", "size": (1024, 1536), "face": True, "steps": 6},
    "v2prop1024noface": {"prompt": "v2prop", "size": (1024, 1536), "face": False, "steps": 4},
    "cam1024":   {"prompt": "v2cam", "size": (1024, 1536), "face": True, "steps": 4},
    "camlegs1024": {"prompt": "v2cam-legs", "size": (1024, 1536), "face": True, "steps": 4},
    "camlegslight1024": {"prompt": "v2cam-legs-pro-light", "size": (1024, 1536), "face": True, "steps": 4},
    "p2camlegs1024": {"prompt": "v2cam-legs-pose2", "size": (1024, 1536), "face": True, "steps": 4},
    "fix_p2cam1024": {"prompt": "v2cam-pose2", "size": (1024, 1536), "face": True, "steps": 4, "fix": True},
    "fix_p2camlegs1024": {"prompt": "v2cam-legs-pose2", "size": (1024, 1536), "face": True, "steps": 4, "fix": True},
    "p2camlegslight1024": {"prompt": "v2cam-legs-pose2-pro-light", "size": (1024, 1536), "face": True, "steps": 4},
}


def run(name: str, subjects: list[str], seed: int = 7):
    cfg = CONFIGS[name]
    d = lab.out_dir("studio", name)
    rows, sheet = {}, []
    for s in subjects:
        sid = s[:2]
        who, hijab = WHO[sid]
        src = Image.open(os.path.join(lab.ROOT, "subjects", f"SCENARIO-{s}.png")).convert("RGB")
        reading = {}
        if cfg.get("build") == "read":
            reading = lab.build_of(src)
        elif cfg.get("build") == "truth":
            reading = {"build": BUILD[sid]}
        elif cfg.get("build") == "over":      # as production: asked about the unstretched photo, framed
            from istyles_ai import physique
            f0, m0 = person_prep.frame(src)
            reading = physique.from_overweight(lab.describe(m0["hires"] if m0.get("hires") is not None else f0,
                                                            physique.OVER_PROMPT, 8))
        fix = cfg.get("fix")
        if fix == "auto":                     # stretching the legs made heavy legs look thin: not for a heavy body
            fix = reading.get("build") != "plus-size"
        photo, fixinfo = (proportion.correct(src, child=who in ("boy", "girl")) if fix else (src, {}))
        framed, meta = person_prep.frame(photo)
        face_ref = person_prep.face_reference(meta, framed) if cfg["face"] else None
        w, h = cfg["size"]
        ref = (meta["hires"] if meta.get("hires") is not None else framed).resize((w, h), Image.LANCZOS)
        refs = [ref] + ([face_ref] if face_ref is not None else [])
        prompt = studio_prompt({**cfg, "_build": reading}, who, hijab, None, 2 if face_ref is not None else None)
        out, secs = lab.gen(prompt, refs, w, h, cfg["steps"], seed)
        steps_dir = lab.out_dir("studio", name, "steps")
        if fixinfo.get("stretched", 1.0) > 1.0:
            lab.save(photo.convert("RGB"), os.path.join(steps_dir, f"{s}_1fixed.jpg"))
        lab.save(ref, os.path.join(steps_dir, f"{s}_2ref.jpg"))
        if face_ref is not None:
            lab.save(face_ref, os.path.join(steps_dir, f"{s}_3face.jpg"))
        lab.save(out, os.path.join(steps_dir, f"{s}_4raw.jpg"))
        final = person_prep.upscale(out, 2) if w < 1000 else out
        final = person_prep.restage(final)
        sc = lab.score(src, final)
        sc["seconds"] = secs
        sc["fix"] = fixinfo
        sc["truth"] = BUILD.get(sid)
        sc["reading"] = reading
        if cfg.get("build"):
            sc["out_build"] = lab.build_of(final)
        rows[s] = sc
        lab.save(final, os.path.join(d, f"{s}.png"))
        sheet.append((final, f"{s} id {sc.get('identity')} heads {sc.get('heads')}\nsharp {sc.get('sharp')} {secs}s"))
        print(name, s, sc, flush=True)
    lab.dump({"config": cfg, "prompt_example": prompt, "rows": rows}, os.path.join(d, "scores.json"))
    lab.sheet(sheet, os.path.join(d, "sheet.jpg"), cell_h=520, cols=7)
    ok = [r for r in rows.values() if r.get("identity") is not None]
    print("SUMMARY", name, "mean id", round(sum(r["identity"] for r in ok) / max(1, len(ok)), 3),
          "heads", sorted(r.get("heads") for r in rows.values() if r.get("heads")), flush=True)


if __name__ == "__main__":
    run(sys.argv[1], sys.argv[2:] or DEFAULT)
