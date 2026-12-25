"""Body pose on this Mac, no network: MediaPipe Pose Landmarker (Apache-2.0, weights/mediapipe) for 33 body points,
OpenCV SFace (Apache-2.0, weights/sface) to check that a generated pose still shows the same person.

detect()      photo -> pose summary: facing, arms, full body in frame, plus try-on advice.
same_person() two photos -> cosine similarity of the main faces (SFace; >= 0.363 = same person, OpenCV's threshold).
POSES         the pose suggestions offered after the body photo is processed, each with a check of the result.
"""
from __future__ import annotations

import os
import threading

import numpy as np
from PIL import Image

HERE = os.path.dirname(__file__)
POSE_MODEL = os.environ.get("POSE_MODEL", os.path.join(HERE, "..", "weights", "mediapipe", "pose_landmarker_full.task"))
SFACE = os.environ.get("SFACE_ONNX", os.path.join(HERE, "..", "weights", "sface", "face_recognition_sface_2021dec.onnx"))
SAME_PERSON = 0.363          # SFace cosine threshold recommended by OpenCV
HAIR_MODEL = os.environ.get("HAIR_MODEL", os.path.join(HERE, "..", "weights", "mediapipe", "selfie_multiclass_256x256.tflite"))
# hair pixels / face-skin pixels in the head crop: every covered hijab 0-0.05, any hair showing (a fringe under the
# scarf, the scarf off) 0.17 and up, uncovered heads 0.65-2.1 (41 lab photos, 2026-12-24)
HAIR_SHOWN = 0.10

_LOCK = threading.Lock()     # MediaPipe and OpenCV DNN objects are not thread-safe
_M: dict = {}

# MediaPipe landmark ids
NOSE, L_EYE, R_EYE = 0, 2, 5
L_SH, R_SH, L_EL, R_EL, L_WR, R_WR = 11, 12, 13, 14, 15, 16
L_HIP, R_HIP, L_KN, R_KN, L_AN, R_AN = 23, 24, 25, 26, 27, 28

ADVICE = {
    "no_body": "No body found. Stand back so your whole body is in the photo.",
    "feet_cut_off": "Your feet are cut off. Include your whole body, head to feet.",
    "head_cut_off": "Your head is cut off. Leave a little space above your head.",
    "side_on": "You are turned sideways. Face the camera so the clothes can be shown fully.",
    "back_turned": "Your back is to the camera. Face the camera.",
    "arms_cover_body": "Your arms cover your body. Let them hang relaxed at your sides.",
    "arms_raised": "Your arms are raised. Let them hang relaxed at your sides.",
    "too_small": "You are far from the camera. Come closer so you fill most of the height of the photo.",
    "several_people": "More than one person is in the photo. A solo photo works best.",
}


def available() -> bool:
    return os.path.exists(POSE_MODEL)


def _landmarker():
    if "pose" not in _M:
        from mediapipe.tasks.python import vision
        from mediapipe.tasks.python.core.base_options import BaseOptions
        opts = vision.PoseLandmarkerOptions(base_options=BaseOptions(model_asset_path=POSE_MODEL),
                                            running_mode=vision.RunningMode.IMAGE, num_poses=2,
                                            min_pose_detection_confidence=0.5)
        _M["pose"] = vision.PoseLandmarker.create_from_options(opts)
    return _M["pose"]


def _segmenter():
    if "hair" not in _M:
        from mediapipe.tasks.python import vision
        from mediapipe.tasks.python.core.base_options import BaseOptions
        opts = vision.ImageSegmenterOptions(base_options=BaseOptions(model_asset_path=HAIR_MODEL),
                                            output_category_mask=True, output_confidence_masks=True)
        _M["hair"] = vision.ImageSegmenter.create_from_options(opts)
    return _M["hair"]


def hair_shown(img: Image.Image) -> dict | None:
    """Whether hair shows on the head, from MediaPipe's selfie multiclass segmenter (Apache-2.0, on this Mac) on a
    crop around the face: {"shown": bool, "ratio": hair/face-skin pixels}. None = no face or no model (the caller
    decides). The local vision model answered "hair visible" for every covered hijab (0 of 28 right), this 41/41."""
    import mediapipe as mp
    from . import person_prep
    if not os.path.exists(HAIR_MODEL):
        return None
    faces = person_prep.detect_faces(img, 0.6)
    if not faces:
        return None
    x, y, w, h = max(faces, key=lambda f: f[2] * f[3])[:4]
    cx = x + w / 2
    crop = img.convert("RGB").crop((int(max(0, cx - w * 1.4)), int(max(0, y - h * 1.0)),
                                    int(min(img.width, cx + w * 1.4)), int(min(img.height, y + h * 1.7))))
    with _LOCK:
        res = _segmenter().segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(np.asarray(crop))))
    cat = np.squeeze(res.category_mask.numpy_view())
    hair = int((np.squeeze(res.confidence_masks[1].numpy_view()) > 0.5).sum())
    face = int((cat == 3).sum())
    if face < 200:
        return None
    ratio = hair / face
    return {"shown": ratio >= HAIR_SHOWN, "ratio": round(ratio, 3)}


def landmarks(img: Image.Image) -> list[np.ndarray]:
    """Each person found: (33, 4) array of x, y (pixels), visibility, presence. Largest person first."""
    import mediapipe as mp
    im = img.convert("RGB")
    s = min(1.0, 1280 / max(im.size))
    if s < 1:
        im = im.resize((round(im.width * s), round(im.height * s)), Image.BILINEAR)
    with _LOCK:
        res = _landmarker().detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(np.asarray(im))))
    people = [np.array([[p.x * img.width, p.y * img.height, p.visibility or 0.0, p.presence or 0.0] for p in pl])
              for pl in res.pose_landmarks]
    return sorted(people, key=lambda a: -(np.ptp(a[:, 1]) * np.ptp(a[:, 0])))


def _seen(a: np.ndarray, i: int, w: int, h: int, v: float = 0.5) -> bool:
    x, y, vis = a[i, 0], a[i, 1], a[i, 2]
    return bool(vis >= v and -0.01 * w <= x <= 1.01 * w and -0.01 * h <= y <= 1.01 * h)


def describe(a: np.ndarray, w: int, h: int) -> dict:
    """Pose words from one person's landmarks (image-independent thresholds, relative to the torso)."""
    sh = (a[L_SH, :2] + a[R_SH, :2]) / 2
    hip = (a[L_HIP, :2] + a[R_HIP, :2]) / 2
    torso = max(float(np.linalg.norm(hip - sh)), 1.0)
    width = abs(float(a[L_SH, 0] - a[R_SH, 0])) / torso
    face = _seen(a, NOSE, w, h, 0.6) and (_seen(a, L_EYE, w, h, 0.5) or _seen(a, R_EYE, w, h, 0.5))
    if not face:
        facing = "back"
    elif width >= 0.42:
        facing = "front"
    elif width >= 0.2:
        facing = "three_quarter"
    else:
        facing = "side"
    turned = None
    if facing in ("three_quarter", "side"):
        turned = "left" if a[NOSE, 0] > sh[0] else "right"      # the side the person turns towards, as seen

    def near(i, j, k=0.45):
        return float(np.linalg.norm(a[i, :2] - a[j, :2])) < k * torso
    wrists = [i for i in (L_WR, R_WR) if _seen(a, i, w, h, 0.4)]
    raised = [i for i in wrists if a[i, 1] < sh[1] - 0.1 * torso]
    crossed = len(wrists) == 2 and all(sh[1] < a[i, 1] < hip[1] for i in wrists) and \
        abs(a[L_WR, 0] - a[R_WR, 0]) < 0.35 * torso and \
        (a[L_WR, 0] - a[R_WR, 0]) * (a[L_SH, 0] - a[R_SH, 0]) < 0          # wrists swapped sides = arms crossed
    elbows_out = all(abs(a[e, 0] - sh[0]) > abs(a[s_, 0] - sh[0]) + 0.28 * torso for e, s_ in ((L_EL, L_SH), (R_EL, R_SH)))
    # hands at hip level (pockets, hips): measured -0.14..-0.09 torso above the hip line on real photos;
    # relaxed arms hang lower, beside the thighs
    level = all(-0.3 < (a[i, 1] - hip[1]) / torso < 0.15 for i in (L_WR, R_WR))
    at_hips = len(wrists) == 2 and level and near(L_WR, L_HIP) and near(R_WR, R_HIP)
    if raised:
        arms = "raised"
    elif crossed:
        arms = "crossed"
    elif at_hips and elbows_out:
        arms = "hands_on_hips"
    elif at_hips:
        arms = "hands_at_hips"          # in pockets, or resting on the hips (elbows close: 0.15 torso measured)
    else:
        arms = "relaxed"
    stride = abs(float(a[L_AN, 1] - a[R_AN, 1])) / torso
    xs, ys = a[:, 0], a[:, 1]
    return {
        "facing": facing, "turned": turned, "arms": arms,
        "full_body": bool(_seen(a, L_AN, w, h) and _seen(a, R_AN, w, h)),
        "head_in_frame": bool(_seen(a, NOSE, w, h, 0.3) and float(a[NOSE, 1]) > 0.02 * h),
        "stepping": bool(stride > 0.12),
        "height_share": round(float(min(ys.max(), h) - max(ys.min(), 0)) / h, 2),
        "box": [round(float(max(xs.min(), 0))), round(float(max(ys.min(), 0))),
                round(float(min(xs.max(), w))), round(float(min(ys.max(), h)))],
        "shoulder_ratio": round(width, 2),
    }


def detect(img: Image.Image) -> dict:
    """Pose summary and try-on advice for a person photo. found=False when no body is visible."""
    people = landmarks(img)
    if not people:
        return {"found": False, "issues": ["no_body"], "advice": [ADVICE["no_body"]]}
    d = describe(people[0], img.width, img.height)
    issues = []
    if not d["full_body"]:
        issues.append("feet_cut_off")
    if not d["head_in_frame"]:
        issues.append("head_cut_off")
    if d["facing"] == "side":
        issues.append("side_on")
    if d["facing"] == "back":
        issues.append("back_turned")
    if d["arms"] == "crossed":
        issues.append("arms_cover_body")
    if d["arms"] == "raised":
        issues.append("arms_raised")
    if d["height_share"] < 0.5:
        issues.append("too_small")
    if len(people) > 1:
        issues.append("several_people")
    return {"found": True, **d, "people": len(people), "issues": issues, "advice": [ADVICE[i] for i in issues]}


# ---------- identity ----------

def _sface():
    if "sface" not in _M:
        import cv2
        _M["sface"] = cv2.FaceRecognizerSF.create(SFACE, "")
    return _M["sface"]


def _face_feature(img: Image.Image):
    import cv2
    from . import person_prep
    a = cv2.cvtColor(np.asarray(img.convert("RGB")), cv2.COLOR_RGB2BGR)
    s = min(1.0, 1600 / max(a.shape[:2]))
    if s < 1:
        a = cv2.resize(a, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    det = cv2.FaceDetectorYN.create(person_prep.YUNET, "", (a.shape[1], a.shape[0]), 0.7)
    _, faces = det.detect(a)
    if faces is None or not len(faces):
        return None
    f = max(faces, key=lambda r: r[2] * r[3])
    rec = _sface()
    return rec.feature(rec.alignCrop(a, f))


def same_person(a: Image.Image, b: Image.Image) -> dict:
    """{"score": cosine, "same": bool} or {"score": None, "same": None, "reason": ...} when a face is missing."""
    if not os.path.exists(SFACE):
        return {"score": None, "same": None, "reason": "face recognizer not installed"}
    with _LOCK:
        fa, fb = _face_feature(a), _face_feature(b)
        if fa is None or fb is None:
            return {"score": None, "same": None, "reason": "no face found"}
        import cv2
        score = float(_sface().match(fa, fb, cv2.FaceRecognizerSF_FR_COSINE))
    return {"score": round(score, 3), "same": score >= SAME_PERSON}


# A generated face must keep the photo's facial hair, or lack of it. SFace compares the inner face, so a beard added
# around a restored face still scores as "the same person" (0.67-0.92 measured on beards put on women). The chin below
# the mouth, relative to the cheeks, is darker with facial hair: measured 0.88 clean-shaven -> 0.55-0.60 with an added
# beard; a bearded photo 0.33 -> 0.41-0.55 when regenerated; correct results moved by at most 0.02 (clean) / 0.22 (beard).
HAIR_ADDED, HAIR_REMOVED = -0.20, 0.30   # cropping alone moved the ratio by up to 0.08
# The cheeks are the reference, so the comparison needs both of them in view. A turned face or a phone held up in a
# mirror selfie puts one cheek box on the bearded jaw or the phone: the founder's bearded gym selfie read 0.82
# ("clean-shaven") and his real beard in every studio photo was rejected as "added" (2026-12-25). Both cheek boxes are
# 0.18-0.34 of the face width on front-on faces (37 measured), 0.02-0.10 on those selfies.
CHEEK_MIN = 0.12
# A face that must not have a beard (women, children): measured 0.78-1.01 clean, 0.50-0.58 with an added beard.
NO_BEARD_MIN = 0.68


def _chin_reading(im: Image.Image) -> tuple[float, bool] | None:
    """(chin / cheek lightness, both cheeks in view) for the largest face; None without a face."""
    import cv2
    from . import person_prep
    a = np.asarray(im.convert("RGB"))
    det = cv2.FaceDetectorYN.create(person_prep.YUNET, "", (a.shape[1], a.shape[0]), 0.6)
    _, faces = det.detect(cv2.cvtColor(a, cv2.COLOR_RGB2BGR))
    if faces is None or not len(faces):
        return None
    f = max(faces, key=lambda r: r[2] * r[3])
    x, y, w, h = f[:4]
    eye_y, nose_x = (f[5] + f[7]) / 2, f[8]
    mouth_l, mouth_r, mouth_y = min(f[10], f[12]), max(f[10], f[12]), (f[11] + f[13]) / 2
    L = cv2.cvtColor(a, cv2.COLOR_RGB2LAB)[..., 0].astype(np.float32)

    def region(x0, y0, x1, y1):
        return L[int(max(0, y0)):int(max(0, y1)), int(max(0, x0)):int(max(0, x1))].ravel()
    mw = mouth_r - mouth_l
    chin = region(mouth_l - 0.15 * mw, mouth_y + 0.10 * h, mouth_r + 0.15 * mw, y + 1.02 * h)
    cheeks = np.concatenate([region(x + 0.12 * w, eye_y + 0.18 * h, nose_x - 0.12 * w, mouth_y - 0.05 * h),
                             region(nose_x + 0.12 * w, eye_y + 0.18 * h, x + 0.88 * w, mouth_y - 0.05 * h)])
    if chin.size < 20 or cheeks.size < 20:
        return None
    return float(chin.mean() / max(1.0, cheeks.mean())), both_cheeks(float(x), float(w), float(nose_x))


def both_cheeks(x: float, w: float, nose_x: float) -> bool:
    """Are both cheek boxes (face box x..x+w, split at the nose) at least CHEEK_MIN of the face width?"""
    return min(nose_x - 0.12 * w - (x + 0.12 * w), x + 0.88 * w - (nose_x + 0.12 * w)) >= CHEEK_MIN * w


def chin_darkness(im: Image.Image) -> float | None:
    """Mean lightness below the mouth (chin) divided by that of the cheeks; None without a face."""
    r = _chin_reading(im)
    return None if r is None else r[0]


def facial_hair_kept(original: Image.Image, generated: Image.Image, beard_possible: bool = False) -> dict:
    """{"ok": bool | None, "change": ..., "why": ...}: did the generated face gain or lose facial hair?
    beard_possible: a man's profile. When the photo's face is turned or covered (no fair comparison), a face that may
    have a beard passes (the identity check still decides) and any other face must not look bearded."""
    with _LOCK:
        ra, rb = _chin_reading(original), _chin_reading(generated)
    if ra is None or rb is None:
        return {"ok": None, "why": "no face found"}
    (a, frontal), b = ra, rb[0]
    if not frontal:
        if not beard_possible and b < NO_BEARD_MIN:
            return {"ok": False, "chin": round(b, 3), "why": "facial hair added"}
        return {"ok": True, "chin": round(b, 3), "why": "photo's face turned or covered: not compared"}
    change = round(b - a, 3)
    if change < HAIR_ADDED:
        return {"ok": False, "change": change, "why": "facial hair added"}
    if change > HAIR_REMOVED:
        return {"ok": False, "change": change, "why": "facial hair removed"}
    return {"ok": True, "change": change}


# ---------- pose suggestions ----------

POSES: dict[str, dict] = {
    # "check" is strict: a suggestion is kept only when MediaPipe sees that pose (not the photo's own pose again),
    # and a pose the photo already shows is not suggested.
    # "woman"/"man": the wording for that profile (base_layer). The neutral wording made women stand like men, with a
    # man's straight body (2026-12-24); the arm position stays the same so the same check applies. Never "knee bent"
    # or "weight on one leg" alone: it made women kick a leg up; both feet are always flat on the floor.
    "front_relaxed": {"label": "Straight on",
                      "words": "standing straight and facing the camera, both arms hanging straight down beside the body "
                               "with the hands empty and visible (not in pockets, not on the hips)",
                      "woman": "standing facing the camera in a relaxed catalogue pose, both feet flat on the floor a "
                               "little apart, the weight resting slightly more on one leg so the hips tilt gently, shoulders "
                               "relaxed, both arms hanging softly beside the body with the hands empty and visible",
                      "man": "standing tall and facing the camera, feet shoulder-width apart, shoulders squared, both arms "
                             "hanging straight down beside the body with the hands empty and visible",
                      "check": lambda d: d["facing"] == "front" and d["arms"] == "relaxed"},
    "three_quarter": {"label": "Three-quarter turn",
                      "words": "standing with the body turned about 30 degrees to one side, head and face turned to the camera, "
                               "arms relaxed",
                      "woman": "standing with the body turned about 30 degrees to one side, both feet flat on the floor with "
                               "one foot a little in front of the other, hips gently shifted, head and face turned to the "
                               "camera, arms relaxed",
                      "man": "standing with the body turned about 30 degrees to one side, feet planted apart, shoulders "
                             "back, head and face turned to the camera, arms relaxed",
                      "check": lambda d: d["facing"] == "three_quarter" and d["arms"] != "crossed"},
    "hands_in_pockets": {"label": "Hands in pockets",
                         "words": "standing facing the camera with both hands casually in the front trouser pockets",
                         "woman": "standing facing the camera in a relaxed catalogue pose, both feet flat on the floor a "
                                  "little apart with one hip gently out, both hands resting lightly at the front pockets with "
                                  "the thumbs hooked in, elbows soft and close to the waist, shoulders relaxed",
                         "man": "standing tall facing the camera, feet shoulder-width apart, both hands casually in the "
                                "front trouser pockets, shoulders relaxed and squared",
                         "check": lambda d: d["facing"] in ("front", "three_quarter") and d["arms"] == "hands_at_hips"},
    "hands_on_hips": {"label": "Hands on hips", "words": "standing facing the camera with both hands on the hips, "
                                                         "elbows pointing out to the sides",
                      "woman": "standing facing the camera with both hands resting on her waist, elbows out to the sides, "
                               "both feet flat on the floor a little apart and the hips gently shifted",
                      "man": "standing tall facing the camera with both hands on the hips, elbows pointing out to the sides, "
                             "feet shoulder-width apart",
                      "check": lambda d: d["facing"] in ("front", "three_quarter") and d["arms"] == "hands_on_hips"},
    "walking": {"label": "Mid-step", "words": "walking towards the camera mid-step, one foot in front of the other, arms "
                                              "swinging naturally",
                "woman": "walking towards the camera in a light model walk, one foot placed in front of the other, "
                         "hips swaying gently, arms swinging softly",
                "man": "walking towards the camera with a confident stride, one foot in front of the other, arms swinging "
                       "naturally",
                "check": lambda d: d["facing"] in ("front", "three_quarter") and d["stepping"]},
}
DEFAULT_POSES = ("front_relaxed", "three_quarter", "hands_in_pockets", "walking")

# The studio photo (the standard base picture every try-on starts from): one calm catalogue pose per person, both feet
# flat on the floor and the arms free so every garment shows. Lab-tested on 18 fictional people (2026-12-24).
STUDIO_POSE = {
    "man": "standing tall and facing the camera, feet hip-width apart and both flat on the floor, shoulders relaxed and "
           "squared, arms hanging relaxed at the sides with the hands empty",
    # "the weight more on one leg" gave a woman a third leg (2026-12-24): the legs are simply apart and straight; the
    # women's pose differs in the posture and arms
    "woman": "standing facing the camera in a relaxed elegant catalogue pose, feet hip-width apart and both flat on the "
             "floor, two straight legs clearly apart, shoulders relaxed and back, arms hanging softly at the sides with a "
             "slight bend at the elbows and the hands empty",
    "child": "standing naturally facing the camera, feet a little apart and both flat on the floor, arms relaxed at the "
             "sides with the hands empty, a friendly relaxed expression",
    "": "standing straight and facing the camera, both feet flat on the floor a little apart, arms relaxed at the sides "
        "with the hands empty",
}
STUDIO = {"label": "Studio photo",
          "check": lambda d: d["facing"] in ("front", "three_quarter") and d["arms"] in ("relaxed", "hands_at_hips")}


def studio_words(who: str) -> str:
    return STUDIO_POSE["child" if who in ("boy", "girl", "child") else who if who in STUDIO_POSE else ""]


def sex_of(base_layer: str) -> str:
    """The profile's own choice of base layer says who the person is; anything else stays neutral (never guessed)."""
    return {"bra_briefs": "woman", "boxers": "man"}.get(base_layer or "", "")


def pose_words(pose_id: str, sex: str = "") -> str:
    return POSES[pose_id].get(sex) or POSES[pose_id]["words"]


def pose_prompt(pose_id: str, m: dict | None = None, sex: str = "") -> str:
    # Never name facial features the photo may not have (an earlier "beard" here put beards on women): the face is
    # copied from image 1, and check_suggestion() rejects a result whose lower face differs from the photo.
    from . import prompts       # one standard form for every image prompt
    return prompts.person(f"Change only the pose: {pose_words(pose_id, sex)}", m)


def legs_seen(img: Image.Image, mask: np.ndarray | None = None) -> int | None:
    """How many legs the silhouette shows below the hands (a studio photo: 2, or 1 when they touch or under a long
    dress). 3 or more is an extra leg drawn by the image model (a third foot appeared on a woman whose phone photo had
    wide trousers, 2026-12-24); None when there is no standing figure to measure."""
    from . import person_prep
    m = (person_prep._mask(img) if mask is None else mask) > 128
    rows = np.where(m.any(axis=1))[0]
    if len(rows) < 50:
        return None
    top, sole = int(rows.min()), int(rows.max())
    h = sole - top
    min_w, min_gap = max(3, int(0.008 * m.shape[1])), max(2, int(0.004 * m.shape[1]))
    counts = []
    for f in (0.02, 0.05, 0.09, 0.13, 0.17, 0.21):
        xs = np.flatnonzero(m[int(sole - f * h)])
        if not len(xs):
            counts.append(0)
            continue
        cut = np.flatnonzero(np.diff(xs) > min_gap)          # a gap wider than min_gap separates two legs
        starts, ends = np.r_[xs[0], xs[cut + 1]], np.r_[xs[cut], xs[-1]]
        counts.append(int(((ends - starts + 1) >= min_w).sum()))
    counts.sort()
    return counts[len(counts) // 2]          # the median row: one odd row (a shoelace, a shadow) does not decide


def check_suggestion(original: Image.Image, generated: Image.Image, pose_id: str, beard_possible: bool = False) -> dict:
    """Is the generated photo usable: a full body in the asked pose, the same person (SFace) and the same facial hair,
    or lack of it (SFace alone passed beards put on women)?"""
    d = detect(generated)
    ident = same_person(original, generated)
    hair = facial_hair_kept(original, generated, beard_possible)
    pose_ok = bool(d.get("found")) and d.get("full_body", False) and (STUDIO if pose_id == "studio" else POSES[pose_id])["check"](d)
    legs = legs_seen(generated) if pose_ok else None
    out = {"pose_ok": pose_ok, "pose": {k: d.get(k) for k in ("facing", "turned", "arms", "full_body", "stepping")},
           "identity": ident, "facial_hair": hair, "legs": legs,
           "usable": pose_ok and ident.get("same") is True and hair.get("ok") is True and not (legs or 0) >= 3}
    if (legs or 0) >= 3:
        out["why"] = "an extra leg was drawn"
    return out
