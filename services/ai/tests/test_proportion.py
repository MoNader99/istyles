"""The leg-length correction of the studio photo: the face and torso are never touched, only the part below the hips
is stretched, never beyond MAX_STRETCH, and a child gets a lower target."""
import numpy as np
from PIL import Image

from istyles_ai import proportion


def _photo():
    a = np.zeros((1000, 400, 3), np.uint8)
    a[:, :, 0] = np.arange(1000)[:, None] % 256         # every row is recognisable
    a[:, :, 1] = np.arange(1000)[:, None] // 256
    return Image.fromarray(a)


def _fake(monkeypatch, hip, sole=990, top=10, sh=300):
    monkeypatch.setattr(proportion, "measure", lambda img: {"shoulder_y": sh, "hip_y": hip, "ankle_y": sole - 10,
                                                             "top": top, "sole": sole, "ratio": 1.2,
                                                             "hip_frac": (sole - hip) / (sole - top)})


def test_short_legs_are_stretched_below_the_hips_only(monkeypatch):
    _fake(monkeypatch, hip=520, sh=300)                  # legs 470 of 980: hip_frac 0.48, a phone held at chest height
    img = _photo()
    out, info = proportion.correct(img)
    f = info["stretched"]
    assert 1.02 < f < proportion.MAX_STRETCH and info["hip_frac"] == 0.48
    a, b = np.asarray(img), np.asarray(out)
    ramp = 0.25 * (520 - 300)
    assert np.array_equal(a[:int(520 - ramp)], b[:int(520 - ramp)])   # head and torso pixel-identical
    assert out.height > img.height and out.width == img.width
    hip_out = 520 + ramp * (f - 1) / 2                   # where the hip row lands
    sole_out = hip_out + (990 - 520) * f
    assert abs((sole_out - hip_out) / (sole_out - 10) - proportion.TARGET["adult"]) < 0.01
    # the row that was the soles really is there in the output
    src_row = int(np.asarray(img)[990, 0, 0]) + 256 * int(np.asarray(img)[990, 0, 1])
    got = int(b[int(round(sole_out)), 0, 0]) + 256 * int(b[int(round(sole_out)), 0, 1])
    assert abs(got - src_row) <= 1


def test_natural_legs_are_left_alone(monkeypatch):
    _fake(monkeypatch, hip=420)                          # hip_frac 0.58: already long
    img = _photo()
    out, info = proportion.correct(img)
    assert out is img and info["stretched"] == 1.0


def test_stretch_is_capped_and_children_get_a_lower_target(monkeypatch):
    _fake(monkeypatch, hip=800)                          # hip_frac 0.19: a broken measurement must not make stilts
    assert proportion.correct(_photo())[1]["stretched"] == proportion.MAX_STRETCH
    _fake(monkeypatch, hip=540)                          # hip_frac 0.46: short for an adult, about right for a child
    assert proportion.correct(_photo())[1]["stretched"] > 1.02
    assert proportion.correct(_photo(), child=True)[1]["stretched"] < proportion.correct(_photo())[1]["stretched"]


def test_no_full_body_means_no_change(monkeypatch):
    monkeypatch.setattr(proportion, "measure", lambda img: None)
    img = _photo()
    out, info = proportion.correct(img)
    assert out is img and info["stretched"] == 1.0
