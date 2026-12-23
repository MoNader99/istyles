"""Garment studio plumbing. No Claude calls: `claude` is replaced by a fake binary or the runner is monkeypatched."""
import json
import os
import stat

import numpy as np
import pytest
from PIL import Image

from istyles_ai import claude_code as cc, garment_studio as gs, studio


def _analysis(in_frame=True, touching=False):
    return {"fully_in_frame": in_frame, "cut_off_edges": [] if in_frame else ["left"],
            "other_objects": [{"label": "belt", "touches_garment": touching, "box": {"x0": 0, "y0": 0, "x1": 1, "y1": 1}}],
            "retake_advice": "Lay it flat."}


def test_photo_status_usable_only_when_whole_and_clean():
    assert gs.photo_status(_analysis())["usable"] is True
    s = gs.photo_status(_analysis(in_frame=False, touching=True))
    assert s["usable"] is False
    assert any("cut off" in r for r in s["reasons"]) and any("belt" in r for r in s["reasons"])
    assert s["retake_advice"] == "Lay it flat."


@pytest.mark.parametrize("bad", ['<svg><script>x</script></svg>', '<svg><foreignObject/></svg>',
                                 '<svg><image href="http://x"/></svg>', '<svg><use href="http://x/a"/></svg>'])
def test_render_svg_rejects_unsafe(bad, tmp_path):
    with pytest.raises(ValueError):
        gs.render_svg(bad, str(tmp_path / "o.png"))


def test_revise_sends_only_illustration_fixes(monkeypatch):
    seen = {}

    def fake_run(prompt, images, schema=None, **kw):
        seen["prompt"], seen["images"] = prompt, set(images)
        return cc.Result(data={"svg": "<svg/>"}, seconds=0.1, cost_usd=None, raw={})

    monkeypatch.setattr(cc, "run", fake_run)
    img = Image.new("RGB", (40, 50))
    gs.revise_flat(img, "shirt", "<svg>OLD</svg>", img, ["Photo: reshoot", "Illustration: close the underarm gaps"])
    assert "close the underarm gaps" in seen["prompt"] and "reshoot" not in seen["prompt"]
    assert "<svg>OLD</svg>" in seen["prompt"] and seen["images"] == {"item.jpg", "current.png"}


def test_clean_mask_drops_islands_and_pulls_edge_in():
    m = np.zeros((200, 200), np.uint8)
    m[50:150, 50:150] = 255        # garment
    m[5:15, 5:15] = 255            # detached clutter
    out = np.asarray(studio.clean_mask(Image.fromarray(m)))
    assert out[10, 10] == 0
    assert out[100, 100] == 255
    assert out[50, 100] < 128      # outermost row is eroded (decontaminated)


def test_run_strips_api_credentials_and_limits_tools(tmp_path, monkeypatch):
    log = tmp_path / "log.json"
    fake = tmp_path / "claude"
    fake.write_text("#!/usr/bin/env python3\nimport json,os,sys\n"
                    f"json.dump({{'argv':sys.argv,'env':dict(os.environ),'files':os.listdir('.')}},open({str(log)!r},'w'))\n"
                    "print(json.dumps({'is_error':False,'structured_output':{'ok':True},'total_cost_usd':0}))\n")
    fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setattr(cc, "CLAUDE_BIN", str(fake))
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    monkeypatch.setenv("ANTHROPIC_AUTH_TOKEN", "t")
    r = cc.run("hi", {"item.jpg": Image.new("RGB", (8, 8))}, {"type": "object"})
    assert r.data == {"ok": True}
    got = json.loads(log.read_text())
    assert "ANTHROPIC_API_KEY" not in got["env"] and "ANTHROPIC_AUTH_TOKEN" not in got["env"]
    a = got["argv"]
    assert a[a.index("--tools") + 1] == "Read" and "--strict-mcp-config" in a and "--no-session-persistence" in a
    assert got["files"] == ["item.jpg"]


def test_run_raises_on_error_output(tmp_path, monkeypatch):
    fake = tmp_path / "claude"
    fake.write_text("#!/bin/sh\necho '{\"is_error\": true, \"result\": \"credit\"}'\n")
    fake.chmod(0o755)
    monkeypatch.setattr(cc, "CLAUDE_BIN", str(fake))
    with pytest.raises(cc.ClaudeCodeError):
        cc.run("hi", {}, {"type": "object"})
