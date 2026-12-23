"""Claude via the founder's local Claude Code install (subscription), for PRIVATE TESTING ONLY.

Why this exists: during the private test phase the founder powers Claude features with his own Claude plan, which
covers Claude Code. We run `claude -p` headless on this Mac. This is not a product integration: before any
publication, switch to the Claude API (an API key with credits) or a local model. See AI_STRATEGY.md.

Safety:
- ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN are stripped from the child env so the call bills the plan, never an API key.
- Only the Read tool is available, the working dir is a fresh temp dir holding just the input image(s),
  no MCP servers, no user/project settings, no session persistence, slash commands disabled.
- Only garment images go through here. Body photos never do (they stay on the local try-on model).
"""
from __future__ import annotations

import json
import math
import os
import shutil
import subprocess
import tempfile
import time
from dataclasses import dataclass

from PIL import Image

CLAUDE_BIN = os.environ.get("CLAUDE_BIN") or shutil.which("claude") or os.path.expanduser("~/.local/bin/claude")
MODEL = os.environ.get("CLAUDE_CODE_MODEL", "opus")
TIMEOUT_S = int(os.environ.get("CLAUDE_CODE_TIMEOUT_S", "300"))
# Claude 4.7+ high-resolution tier (shared/vision-coordinates.md): long edge 2576, 4784 visual tokens.
MAX_EDGE, MAX_TOKENS = 2576, 4784


def resized_size(width: int, height: int, max_edge: int = MAX_EDGE, max_tokens: int = MAX_TOKENS) -> tuple[int, int]:
    """The size Claude processes an image at (so pixel boxes it returns map 1:1 to what we send)."""
    def fits(w, h):
        return (math.ceil(w / 28) * 28 <= max_edge and math.ceil(h / 28) * 28 <= max_edge
                and math.ceil(w / 28) * math.ceil(h / 28) <= max_tokens)
    if fits(width, height):
        return width, height
    if height > width:
        h, w = resized_size(height, width, max_edge, max_tokens)
        return w, h
    aspect = width / height
    lo, hi = 1, width
    while lo + 1 < hi:
        mid = (lo + hi) // 2
        if fits(mid, max(round(mid / aspect), 1)):
            lo = mid
        else:
            hi = mid
    return lo, max(round(lo / aspect), 1)


def prepare(img: Image.Image) -> Image.Image:
    """Resize to exactly the size Claude will process, so coordinates need no rescaling."""
    w, h = resized_size(*img.size)
    return img if (w, h) == img.size else img.resize((w, h), Image.LANCZOS)


@dataclass
class Result:
    data: object
    seconds: float
    cost_usd: float | None
    raw: dict


class ClaudeCodeError(RuntimeError):
    pass


def run(prompt: str, images: dict[str, Image.Image], schema: dict | None = None, system: str | None = None,
        timeout_s: int = TIMEOUT_S) -> Result:
    """Run one headless Claude Code turn. `images` are written as ./<name> in a fresh temp dir."""
    env = {k: v for k, v in os.environ.items() if k not in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL")}
    with tempfile.TemporaryDirectory(prefix="istyles-claude-") as tmp:
        for name, im in images.items():
            im.convert("RGB").save(os.path.join(tmp, name), quality=92)
        cmd = [CLAUDE_BIN, "-p", prompt, "--output-format", "json", "--model", MODEL,
               "--tools", "Read", "--allowedTools", "Read", "--strict-mcp-config", "--setting-sources", "",
               "--no-session-persistence", "--disable-slash-commands"]
        if schema:
            cmd += ["--json-schema", json.dumps(schema)]
        if system:
            cmd += ["--append-system-prompt", system]
        t0 = time.time()
        try:
            p = subprocess.run(cmd, cwd=tmp, env=env, capture_output=True, text=True, timeout=timeout_s)
        except subprocess.TimeoutExpired as e:
            raise ClaudeCodeError(f"claude timed out after {timeout_s}s") from e
        dt = time.time() - t0
    if p.returncode != 0:
        raise ClaudeCodeError(f"claude exited {p.returncode}: {(p.stderr or p.stdout)[-400:]}")
    try:
        out = json.loads(p.stdout)
    except json.JSONDecodeError as e:
        raise ClaudeCodeError(f"non-JSON output: {p.stdout[-300:]}") from e
    if out.get("is_error"):
        raise ClaudeCodeError(f"claude error: {str(out.get('result'))[-400:]}")
    data = out.get("structured_output") if schema else out.get("result")
    if schema and data is None:
        raise ClaudeCodeError("no structured_output in response")
    return Result(data=data, seconds=round(dt, 1), cost_usd=out.get("total_cost_usd"), raw=out)
