"""Each person's own build in the studio photo: read from their photo, measurements win, unknown answers dropped,
and the words fit a man, a woman or a child (one fixed figure per sex gave everyone the same body)."""
from istyles_ai import physique, prompts


def test_parse_keeps_only_allowed_answers():
    t = 'Sure: {"build": "Plus-size", "belly": "round", "shoulders": "huge", "hips": "wide", "height": 170}'
    assert physique.parse(t) == {"build": "plus-size", "belly": "round", "hips": "wide"}
    assert physique.parse("no json") == {} and physique.parse(None) == {} and physique.parse("{bad json}") == {}


def test_every_build_has_its_own_words_for_each_person():
    for who in ("man", "woman", "boy", "girl"):
        seen = {physique.words(who, {"build": b}) for b in physique.CHOICES["build"]}
        assert len(seen) == 5, who                     # five builds, five different bodies
    w = physique.words("woman", {"build": "plus-size"})
    assert "her own plus-size" in w and "belly" in w and "exactly as heavy as in image 1" in w and "his" not in w
    m = physique.words("man", {"build": "slim"})
    assert "his own slim" in m and "her" not in m
    k = physique.words("girl", {"build": "plus-size"})
    assert "child" in k and "bust" not in k and "plus-size" not in k   # a child is never described like an adult


def test_details_add_to_the_build_without_contradicting_it():
    w = physique.words("woman", {"build": "slim", "shoulders": "broad", "height": "tall"})
    assert w.endswith("with broad shoulders and a tall stature")
    assert physique.words("man", {"build": "plus-size", "belly": "round"}).count("round belly") == 1   # said once
    assert "round belly" in physique.words("man", {"build": "average", "belly": "round"})
    assert "shoulders" not in physique.words("boy", {"build": "average", "shoulders": "broad"})          # children: build only


def test_measurements_win_over_the_photo_and_unknown_stays_neutral():
    heavy = {"heightCm": 165, "weightKg": 92}             # BMI 33.8
    assert "plus-size" in physique.words("woman", {"build": "slim"}, heavy)
    assert "slim" in physique.words("woman", {"build": "plus-size"}, {"heightCm": 175, "weightKg": 55})
    assert physique.words("girl", {"build": "slim"}, heavy) == physique.FIGURE["child"]["slim"]   # not BMI for a child
    assert physique.words("woman", {}) == "a woman's body"
    assert physique.words("", {"build": "slim"}) == ""     # nobody's sex is guessed


def test_studio_prompt_uses_the_persons_build():
    a = prompts.studio_model("standing", None, who="woman", build={"build": "plus-size"})
    b = prompts.studio_model("standing", None, who="woman", build={"build": "slim"})
    assert "plus-size" in a and "slim feminine" in b and a != b
    assert "clearly defined waist" not in prompts.studio_model("standing", None, who="woman")   # no template body


def test_read_asks_the_local_model_only_what_it_answers_reliably(monkeypatch):
    from istyles_ai import gpu
    from PIL import Image
    asked = []
    monkeypatch.setattr(gpu, "describe", lambda img, prompt, n=300: asked.append(prompt) or "Yes.")
    assert physique.read(Image.new("RGB", (8, 8))) == {"build": "plus-size"} and asked == [physique.OVER_PROMPT]
    monkeypatch.setattr(gpu, "describe", lambda img, prompt, n=300: "no")
    assert physique.read(Image.new("RGB", (8, 8))) == {"over": False}
    # not overweight says nothing more: the figure is left to image 1, never a template
    assert physique.words("woman", {"over": False}) == "a woman's body"
    for t in (None, "", "maybe"):                          # offline or unsure: nothing guessed
        monkeypatch.setattr(gpu, "describe", lambda img, prompt, n=300, t=t: t)
        assert physique.read(Image.new("RGB", (8, 8))) == {}


def test_a_heavy_body_is_never_slimmed():
    # "loose clothing hangs over a body of that size" and the leg stretch made heavy people slimmer (2026-12-24)
    assert physique.heavy({"build": "plus-size"}) and not physique.heavy({"over": False}) and not physique.heavy({})
    assert physique.heavy({}, {"heightCm": 160, "weightKg": 90}, "woman")
    h = prompts.studio_model("standing", None, who="woman", build={"build": "plus-size"})
    assert "same heavy body size" in h and "hangs loosely" not in h
    assert "hangs loosely" in prompts.studio_model("standing", None, who="woman", build={"over": False})


def test_a_fit_man_whose_bmi_reads_sturdy_is_drawn_athletic_not_thick():
    # 2026-12-25: the founder (gym-trained) is in the BMI 27-32 band; "solid, sturdy ... a slightly thick waist" drew
    # him chunky. When his photo clearly reads not overweight, the weight is muscle.
    from istyles_ai import physique as PH, prompts as PR
    m = {"heightCm": 180, "weightKg": 92}                     # fictional: BMI 28.4
    assert PR.build_word(m, "man") == "solid, sturdy"
    assert PR.build_word(m, "man", muscular=True) == "fit, athletic"
    assert PH.muscular({"over": False}, m, "man") and not PH.muscular({}, m, "man")
    assert not PH.muscular({"over": False}, m, "woman") and not PH.muscular({"over": False}, {"heightCm": 180, "weightKg": 110}, "man")
    t = PR.studio_model("standing", m, who="man", build={"over": False})
    assert "fit, athletic build" in t and "toned arms" in t and "muscular arms" not in t and "thick waist" not in t and "sturdy" not in t
    t = PR.studio_model("standing", m, who="man", build={})       # no reading: the measurements' word stays
    assert "solid, sturdy" in t
    assert PH.heavier({"over": False}, {"build": "plus-size"}) and not PH.heavier({}, {"build": "plus-size"})
    assert not PH.heavier({"over": False}, {"over": False})


def test_the_try_on_of_a_fit_man_says_athletic_when_his_photo_is_not_overweight():
    from istyles_ai import modesty, outfit_prompt as OP
    m = {"heightCm": 180, "weightKg": 92}                     # fictional: BMI 28.4
    items = [OP.Item("Denim jacket", "outer"), OP.Item("Chinos", "bottom")]
    t = OP.build(items, rules=modesty.Rules("boxers"), body=m, muscular=True)
    assert "fit, athletic build" in t and "sturdy" not in t
    assert "solid, sturdy" in OP.build(items, rules=modesty.Rules("boxers"), body=m)


def test_hair_and_facial_hair_are_voted_over_the_persons_photos(monkeypatch):
    from PIL import Image
    # 2026-12-25: his dark night photo read "straight" hair, his three other photos "curly"; the vote keeps his own
    from istyles_ai import gpu, physique as Ph, prompts
    reads = iter(['{"hair": "black, short, straight", "beard": "thick, full"}',
                  '{"hair": "dark, curly, short", "beard": "thick, stubble"}',
                  '{"hair": "dark, curly, short", "beard": "thick, full, dark"}'])
    monkeypatch.setattr(gpu, "describe", lambda img, prompt, n=300: next(reads))
    crops = [Image.new("RGB", (64, 64))] * 3
    w = Ph.head_words(crops, "man")
    assert w == {"hair": "short dark curly hair", "beard": "a thick dark beard"}
    p = prompts.studio_model("standing", None, face_image=2, who="man", build={"over": False}, head=w)
    assert "His own hair exactly as in his photos: short dark curly hair, not restyled" in p
    assert "His own facial hair: a thick dark beard" in p and "His exact skin tone from image 2, never lighter" in p
    assert "A real everyday man, not a fashion model" in p and "fashion studio model photo" not in p
    # a woman: never facial hair words; a head covering: no hair words either
    monkeypatch.setattr(gpu, "describe", lambda img, prompt, n=300: '{"hair": "long brown wavy", "beard": "thick"}')
    assert Ph.head_words(crops, "woman") == {"hair": "long brown wavy hair"}
    assert Ph.head_words(crops, "woman", head_covering=True) == {}
    p = prompts.studio_model("standing", None, head_covering=True, face_image=2, who="woman", head={"hair": "long brown wavy hair", "beard": "x"})
    assert "own hair" not in p and "facial hair:" not in p and "Her exact skin tone" in p
    # clean-shaven reads stay clean-shaven; offline gives nothing
    monkeypatch.setattr(gpu, "describe", lambda img, prompt, n=300: '{"hair": "short black", "beard": "none"}')
    assert Ph.head_words(crops, "man") == {"hair": "short black hair"}
    monkeypatch.setattr(gpu, "describe", lambda img, prompt, n=300: None)
    assert Ph.head_words(crops, "man") == {}
