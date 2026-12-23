"""Provider chain: order, fallback, resting, privacy guard, dedupe and caching. No network: providers are faked."""
import threading
import time

import pytest
from PIL import Image

from istyles_ai import providers as P


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    P.HEALTH.clear(); P.RESULTS.clear() if hasattr(P.RESULTS, "clear") else None
    for k in ("ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GEMINI_PAID", "NANO_BANANA_ENABLED", "AI_PERSONAL_EXTERNAL", "AI_RECOMMEND"):
        monkeypatch.delenv(k, raising=False)
    yield
    P.HEALTH.clear()


def uniq(n=[0]):
    n[0] += 1
    return f"prompt {n[0]} {time.time()}"


def test_falls_back_to_local_without_keys():
    text, meta = P.json_task("recommend", uniq(), {"type": "object"}, local=lambda: '{"ok":1}')
    assert text == '{"ok":1}' and meta["provider"] == "local"
    assert any("no ANTHROPIC_API_KEY" in t for t in meta["tried"]) and any("no GEMINI_API_KEY" in t for t in meta["tried"])


def test_out_of_credit_provider_rests_and_next_answers(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "x"); monkeypatch.setenv("GEMINI_API_KEY", "y")
    calls = {"claude": 0}
    def claude(*a):
        calls["claude"] += 1
        raise P.ProviderDown("credit balance is too low", rest="credit")
    monkeypatch.setattr(P, "_claude_json", claude)
    monkeypatch.setattr(P, "_gemini_json", lambda *a: '{"g":1}')
    _, meta = P.json_task("recommend", uniq(), {}, local=None)
    assert meta["provider"] == "gemini"
    _, meta2 = P.json_task("recommend", uniq(), {}, local=None)
    assert meta2["provider"] == "gemini" and calls["claude"] == 1          # rested, not retried
    assert any("resting" in t for t in meta2["tried"])


def test_invalid_answer_falls_through(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "y")
    monkeypatch.setattr(P, "_gemini_json", lambda *a: "not json")
    text, meta = P.json_task("recommend", uniq(), {}, local=lambda: '{"l":1}', validate=lambda t: t.startswith("{"))
    assert meta["provider"] == "local" and text == '{"l":1}'


def test_personal_photos_never_leave_without_consent_and_paid_tier(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "x"); monkeypatch.setenv("GEMINI_API_KEY", "y")
    monkeypatch.setattr(P, "_claude_json", lambda *a: pytest.fail("claude must not see personal photos"))
    monkeypatch.setattr(P, "_gemini_json", lambda *a: pytest.fail("gemini must not see personal photos"))
    img = Image.new("RGB", (64, 64))
    _, meta = P.json_task("verify", uniq(), {}, [img], local=lambda: "{}", personal=True)
    assert meta["provider"] == "local"
    monkeypatch.setenv("AI_VERIFY", "gemini:m,local")              # consent, but Gemini free tier still refused
    _, meta = P.json_task("verify", uniq(), {}, [img], local=lambda: "{}", personal=True, consent=True)
    assert meta["provider"] == "local"


def test_personal_photos_go_external_only_with_consent_on_the_paid_tier(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "y"); monkeypatch.setenv("GEMINI_PAID", "1"); monkeypatch.setenv("NANO_BANANA_ENABLED", "1")
    sent = []
    monkeypatch.setattr(P, "_nanobanana_image", lambda *a: sent.append(1) or b"nb")
    img = [Image.new("RGB", (16, 16))]
    assert P.image_task("body_poses", "p", img, local=lambda: b"flux", personal=True)[0] == b"flux"      # no consent
    assert P.image_task("body_poses", "p", img, local=lambda: b"flux", personal=True, consent=True)[0] == b"nb"
    monkeypatch.setenv("AI_PERSONAL_EXTERNAL", "0")                                                     # kill switch
    assert P.image_task("body_poses", "p", img, local=lambda: b"flux", personal=True, consent=True)[0] == b"flux"
    assert sent == [1]


def test_nano_banana_off_until_billing_approved(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "y")
    monkeypatch.setattr(P, "_nanobanana_image", lambda *a: pytest.fail("must stay off"))
    data, meta = P.image_task("product_photo", "p", [Image.new("RGB", (32, 32))], local=lambda: b"local")
    assert data == b"local" and "awaiting billing approval" in meta["tried"][0]


def test_identical_calls_share_one_request_and_are_cached(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "y")
    n = {"c": 0}
    def slow(*a):
        n["c"] += 1; time.sleep(0.3); return '{"x":1}'
    monkeypatch.setattr(P, "_gemini_json", slow)
    prompt, out = uniq(), []
    ts = [threading.Thread(target=lambda: out.append(P.json_task("classify", prompt, {}, local=None))) for _ in range(4)]
    [t.start() for t in ts]; [t.join() for t in ts]
    assert n["c"] == 1 and len(out) == 4 and all(o[0] == '{"x":1}' for o in out)
    _, meta = P.json_task("classify", prompt, {}, local=None)
    assert meta["cached"] is True and n["c"] == 1


def test_chain_is_configurable(monkeypatch):
    monkeypatch.setenv("AI_RECOMMEND", "local")
    assert P.chain("recommend") == [("local", "")]
    assert P.status()["tasks"]["recommend"]["active"] == "local:local"


def test_spending_cap_switches_to_local_and_survives_restart(monkeypatch, tmp_path):
    f = tmp_path / "spend.json"
    monkeypatch.setenv("AI_SPEND_FILE", str(f)); monkeypatch.setenv("AI_SPEND_LIMIT_USD", "0.05")
    monkeypatch.setenv("GEMINI_API_KEY", "y"); monkeypatch.setenv("AI_RECOMMEND", "gemini:m,local")
    def paid(model, *a):
        P.BUDGET.charge(model, 0.03); return '{"g":1}'
    monkeypatch.setattr(P, "_gemini_json", paid)
    assert P.json_task("recommend", uniq(), {}, local=lambda: "{}")[1]["provider"] == "gemini"   # 0.00 + 0.01 <= 0.05
    assert P.json_task("recommend", uniq(), {}, local=lambda: "{}")[1]["provider"] == "gemini"   # 0.03 + 0.01 <= 0.05
    _, meta = P.json_task("recommend", uniq(), {}, local=lambda: "{}")                           # 0.06: capped
    assert meta["provider"] == "local" and any("spending cap reached" in t for t in meta["tried"])
    assert abs(P.Budget().spent() - 0.06) < 1e-9                                                 # read back from disk
    assert P.status()["budget"]["limit_usd"] == 0.05


def test_cap_blocks_images_with_their_larger_reserve(monkeypatch, tmp_path):
    monkeypatch.setenv("AI_SPEND_FILE", str(tmp_path / "s.json")); monkeypatch.setenv("AI_SPEND_LIMIT_USD", "0.05")
    monkeypatch.setenv("GEMINI_API_KEY", "y"); monkeypatch.setenv("NANO_BANANA_ENABLED", "1")
    monkeypatch.setattr(P, "_nanobanana_image", lambda *a: pytest.fail("over the cap"))
    data, meta = P.image_task("product_photo", "p", [Image.new("RGB", (8, 8))], local=lambda: b"flux")
    assert data == b"flux" and "spending cap" in meta["tried"][0]
