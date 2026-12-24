"""The user's real build in every person prompt, and the standard studio base picture. No model needed."""
from istyles_ai import outfit_prompt, pose, prompts


def test_build_word_follows_height_and_weight():
    assert prompts.build_word({"heightCm": 165, "weightKg": 60}) == "slim"
    assert prompts.build_word({"heightCm": 180, "weightKg": 110}) == "plus-size"
    assert prompts.build_word({"heightCm": 165}) == ""


def test_body_sentence_carries_the_measurements():
    s = prompts.body({"heightCm": 165, "weightKg": 60, "waistCm": 68, "bogus": 3})
    assert "slim build" in s and "165 cm tall" in s and "weight 60 kg" in s and "waist 68 cm" in s and "bogus" not in s
    assert "loose clothing" in prompts.body(None)       # without measurements: the body under baggy clothes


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
