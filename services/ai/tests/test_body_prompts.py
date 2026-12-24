"""The user's real build in every person prompt, and the standard studio base picture. No model needed."""
from istyles_ai import outfit_prompt, pose, prompts


def test_build_word_follows_height_and_weight():
    assert prompts.build_word({"heightCm": 165, "weightKg": 60}) == "slim"
    assert prompts.build_word({"heightCm": 180, "weightKg": 110}) == "plus-size"
    assert prompts.build_word({"heightCm": 165}) == ""


def test_body_sentence_carries_the_measurements():
    s = prompts.body({"heightCm": 165, "weightKg": 60, "waistCm": 68, "bogus": 3})
    assert "slim build" in s and "165 cm tall" in s and "weight 60 kg" in s and "waist 68 cm" in s and "bogus" not in s
    assert "loose clothing" in prompts.body(None, loose_hint=True) and "loose" not in prompts.body(None)


def test_every_person_prompt_uses_the_body():
    m = {"heightCm": 165, "weightKg": 60}
    item = outfit_prompt.Item.parse({"name": "black velvet dress", "slot": "full"})
    for p in (outfit_prompt.build([item], body=m), pose.pose_prompt("walking", m), prompts.person_edit("make it red", m=m)):
        assert "slim build, 165 cm tall" in p


def test_studio_model_is_plain_fitted_basics_and_keeps_a_head_covering():
    s = prompts.studio_model("standing facing the camera", {"heightCm": 165, "weightKg": 60})
    assert "fitted crew-neck t-shirt" in s and "slim build" in s and "warm off-white" in s
    h = prompts.studio_model("standing facing the camera", None, head_covering=True)
    assert "over all of the hair" in h and "long-sleeve top to the wrists" in h and "t-shirt" not in h
    for word in (" she ", " her ", " he ", " his ", "beard"):
        assert word not in f" {s.lower()} "


def test_accessory_only_outfit_adds_just_the_piece():
    p = outfit_prompt.build([outfit_prompt.Item.parse({"name": "faux fur knit beanie", "slot": "accessory"})])
    assert "Every piece of clothing from image 1 stays exactly as it is" in p and "beanie from image 2" in p
    for word in ("jacket", "overshirt", "knit,", "vest", "Remove"):     # named garments got drawn (2026-12-24)
        assert word not in p


def test_keep_line_names_no_garments():
    p = outfit_prompt.build([outfit_prompt.Item.parse({"name": "grey trousers", "slot": "bottom"})])
    assert "upper-body clothes from image 1 stay exactly as they are" in p and "jacket" not in p and " hat" not in p


def test_removal_names_the_layer_underneath(monkeypatch):
    assert prompts.removed("Remove the jacket.") == "jacket" and prompts.removed("take off my coat") == "coat"
    assert prompts.removed("make the bag black") == ""
    p = prompts.person_edit("remove the jacket", under="beige knit jumper")
    assert "taken off the jacket and put it away: the beige knit jumper is now the outer layer" in p
    assert "Make only this change: make the bag black" in prompts.person_edit("make the bag black")
    from istyles_ai import gpu, render
    from PIL import Image
    monkeypatch.setattr(gpu, "describe", lambda img, q, n: '{"under": "Beige knit jumper!"}')
    assert render._worn_under(Image.new("RGB", (8, 8)), "jacket") == "beige knit jumper"
    monkeypatch.setattr(gpu, "describe", lambda img, q, n: '{"under": "brown jacket"}')
    assert render._worn_under(Image.new("RGB", (8, 8)), "jacket") == ""         # the removed piece itself: unknown
    monkeypatch.setattr(gpu, "describe", lambda img, q, n: None)
    assert render._worn_under(Image.new("RGB", (8, 8)), "jacket") == ""         # offline


def test_studio_figure_follows_the_profile():
    w = prompts.studio_model("standing", {"heightCm": 165, "weightKg": 60}, face_image=2, who="woman")
    # the subject says woman first and the figure sits in the body sentence (a late "feminine figure" still gave a man's torso)
    assert w.startswith("Image 1 shows a woman. Show this exact same woman") and "Dress her" in w
    # her own build (measurements: BMI 22, "slim" on the one BMI scale), not one figure for every woman
    assert "a slim build" in w and "her own slim feminine figure" in w and "natural feminine" not in w and "women's skinny jeans" in w and "long legs" in w and "85 mm" in w
    # no body-type stereotype: the person's own shoulders are kept
    assert "shoulders narrower than the hips" not in w
    assert "Image 2 is a close-up" in w and "men's" not in w.replace("women's", "")
    m = prompts.studio_model("standing", None, who="man")
    assert m.startswith("Image 1 shows a man.") and "a man's body" in m and "men's" in m and "women" not in m
    h = prompts.studio_model("standing", None, head_covering=True, who="woman")
    assert "over all of the hair and the neck" in h and "long-sleeve top to the wrists" in h and "hairstyle" not in h
    for kid in ("boy", "girl"):
        k = prompts.studio_model("standing", None, who=kid)
        assert "young child" in k and "children's" in k and "long legs" not in k
    n = prompts.studio_model("standing", None)
    assert "woman" not in n and " man " not in n and "Dress them" in n


def test_a_solid_man_is_not_called_full_figured():
    m = {"heightCm": 178, "weightKg": 88}                  # BMI 27.8
    assert prompts.build_word(m) == "full-figured" and prompts.build_word(m, "man") == "solid, sturdy"
    s = prompts.studio_model("standing", m, who="man")
    assert "full-figured" not in s and "solid, sturdy" in s and "thick waist" not in s.replace("slightly thick waist", "")
    assert "plus-size" in prompts.build_word({"heightCm": 170, "weightKg": 100}, "woman")
    assert prompts.build_word({"heightCm": 170, "weightKg": 100}, "man") == "heavy-set"
