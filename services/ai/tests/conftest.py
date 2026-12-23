"""Tests never read services/ai/.env, so they can never call a paid provider with the real keys."""
import os

os.environ["ISTYLES_NO_ENV_FILE"] = "1"
for k in ("ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GEMINI_PAID", "NANO_BANANA_ENABLED", "AI_PERSONAL_EXTERNAL"):
    os.environ.pop(k, None)
import tempfile

os.environ["AI_SPEND_FILE"] = os.path.join(tempfile.mkdtemp(prefix="istyles-spend-"), "ai-spend.json")
