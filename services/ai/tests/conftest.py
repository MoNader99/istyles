"""Tests never read services/ai/.env, so they can never call a paid provider with the real keys."""
import os

os.environ["ISTYLES_NO_ENV_FILE"] = "1"
for k in ("ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GEMINI_PAID", "NANO_BANANA_ENABLED", "AI_PERSONAL_EXTERNAL"):
    os.environ.pop(k, None)
import tempfile

os.environ["AI_SPEND_FILE"] = os.path.join(tempfile.mkdtemp(prefix="istyles-spend-"), "ai-spend.json")

import pytest


@pytest.fixture(autouse=True)
def _legs_without_a_mask_model(monkeypatch):
    """The extra-leg check needs a person mask (BiRefNet); tests give it one or get 2 legs, never a model load."""
    from istyles_ai import pose
    real = pose.legs_seen
    monkeypatch.setattr(pose, "legs_seen", lambda img, mask=None: real(img, mask) if mask is not None else 2)
